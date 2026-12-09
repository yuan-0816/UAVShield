"""Inspection work endpoints: HTTP input/output and error translation only."""

from collections.abc import Callable
from typing import Annotated, Any, Literal, TypeVar

from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse, Response

from uavshield.errors import ApiError, ApiIssue, error_response
from uavshield.http_cache import conditional_file_response
from uavshield.image_content import cache_control_for
from uavshield.inspection_work.material_storage import (
    ImageContentInvalidError,
    MaterialDestinationInvalidError,
    MaterialWriteError,
)
from uavshield.inspection_work.models import (
    InspectionAnswerRequest,
    InspectionCanvasCommandRequest,
    InspectionCompletionBlocked,
    InspectionFieldCreateRequest,
    InspectionFieldDeleteRequest,
    InspectionFieldsResponse,
    InspectionFieldUpdateRequest,
    InspectionFigureGroupCreateRequest,
    InspectionFigureGroupDeleteRequest,
    InspectionFigureUsageCreateRequest,
    InspectionFigureUsageDeleteRequest,
    InspectionFlowProblemsResponse,
    InspectionMaterialConfirmMissingRequest,
    InspectionMaterialCopyRequest,
    InspectionMaterialDeleteRequest,
    InspectionMaterialDescriptionRequest,
    InspectionMaterialListResponse,
    InspectionMaterialPurgeRequest,
    InspectionMaterialRecord,
    InspectionMaterialRestoreRequest,
    InspectionMaterialTargetRequest,
    InspectionMaterialTrashListResponse,
    InspectionModeSwitchRequest,
    InspectionScenarioCommandRequest,
    InspectionScenarioConnectionDeleteRequest,
    InspectionScenarioConnectionRequest,
    InspectionScenarioDeleteRequest,
    InspectionScenarioFieldCreateRequest,
    InspectionScenarioFieldDeleteRequest,
    InspectionScenarioFieldUpdateRequest,
    InspectionScenarioNodeDeleteRequest,
    InspectionScenarioNodeRequest,
    InspectionScenarioOptionDeleteRequest,
    InspectionScenarioOptionRequest,
    InspectionScenarioOrderRequest,
    InspectionStatusCommandRequest,
    InspectionStructureCopyImpact,
    InspectionStructureCopyRequest,
    InspectionTestItemNav,
    InspectionUploadsBlocked,
    InspectionWorkResponse,
    InspectionWorkSaveRequest,
    InspectionWorkspaceResponse,
    MaterialTrashRecord,
    ScenarioDeleteImpact,
    WorkTarget,
)
from uavshield.inspection_work.service import (
    InspectionCopyPairInvalidError,
    InspectionCopyTargetOccupiedError,
    InspectionFieldConfirmRequiredError,
    InspectionFieldInUseError,
    InspectionFieldNotFoundError,
    InspectionFigureGroupInUseError,
    InspectionFigureGroupNotFoundError,
    InspectionFigureUsageNotFoundError,
    InspectionModeNotApplicableError,
    InspectionWorkCompletedError,
    InspectionWorkInactiveError,
    InspectionWorkIncompleteError,
    InspectionWorkInvalidError,
    InspectionWorkNotCompletedError,
    InspectionWorkNotFoundError,
    InspectionWorkPeriodLockedError,
    InspectionWorkRevisionConflictError,
    InspectionWorkService,
    InspectionWorkUploadsPendingError,
    InspectionWorkWriteError,
    MaterialCopySameTargetError,
    MaterialCopySourceInvalidError,
    MaterialDescriptionInvalidError,
    MaterialDimensionsTooLargeError,
    MaterialInUseError,
    MaterialNotFoundError,
    MaterialNotMissingError,
    MaterialPurgeConfirmRequiredError,
    MaterialTooLargeError,
    ScenarioDeleteConfirmRequiredError,
)
from uavshield.projects.error_translation import (
    PROJECT_ERROR_TYPES,
    project_error_response,
    project_issues,
)

T = TypeVar("T")

RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ApiError},
    409: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}


def _usage_issues(usages: list[str]) -> list[ApiIssue]:
    """One structured issue per location that still references the photo."""
    return [
        ApiIssue(
            field_path="material_id",
            message_key="errors.inspectionWork.materialInUseLocation",
            params={"location": usage},
        )
        for usage in usages
    ]


def _run[T](operation: Callable[[], T]) -> T | JSONResponse:
    try:
        return operation()
    except PROJECT_ERROR_TYPES as error:
        return project_error_response(error)
    except InspectionWorkNotFoundError:
        return error_response(404, "inspection_work_not_found", "errors.inspectionWork.notFound")
    except InspectionFieldNotFoundError:
        return error_response(
            404, "inspection_field_not_found", "errors.inspectionWork.fieldNotFound"
        )
    except InspectionFieldInUseError as error:
        return error_response(
            409,
            "inspection_field_in_use",
            "errors.inspectionWork.fieldInUse",
            field_path="field_id",
            issues=[
                ApiIssue(
                    field_path="field_id",
                    message_key="errors.inspectionWork.fieldInUseLocation",
                    params={"location": location},
                )
                for location in error.locations
            ],
        )
    except InspectionFieldConfirmRequiredError:
        return error_response(
            422,
            "inspection_field_confirm_required",
            "errors.inspectionWork.fieldConfirmRequired",
            field_path="confirm",
        )
    except InspectionFigureGroupNotFoundError:
        return error_response(
            404,
            "inspection_figure_group_not_found",
            "errors.inspectionWork.figureGroupNotFound",
            field_path="group_id",
        )
    except InspectionFigureUsageNotFoundError:
        return error_response(
            404,
            "inspection_figure_usage_not_found",
            "errors.inspectionWork.figureUsageNotFound",
            field_path="usage_id",
        )
    except InspectionFigureGroupInUseError as error:
        return error_response(
            409,
            "inspection_figure_group_in_use",
            "errors.inspectionWork.figureGroupInUse",
            field_path="group_id",
            issues=[
                ApiIssue(
                    field_path="group_id",
                    message_key="errors.inspectionWork.figureGroupInUseLocation",
                    params={"location": location},
                )
                for location in error.locations
            ],
        )
    except InspectionWorkInactiveError:
        return error_response(409, "inspection_work_inactive", "errors.inspectionWork.inactiveWork")
    except InspectionWorkPeriodLockedError:
        return error_response(
            409,
            "inspection_work_period_locked",
            "errors.inspectionPeriod.locked",
            field_path="period",
        )
    except InspectionWorkCompletedError:
        return error_response(
            409, "inspection_work_completed", "errors.inspectionWork.workCompleted"
        )
    except InspectionWorkIncompleteError as error:
        return JSONResponse(
            status_code=422,
            content=InspectionCompletionBlocked(
                code="inspection_work_incomplete",
                message_key="errors.inspectionWork.incomplete",
                problems=error.problems,
            ).model_dump(),
        )
    except InspectionWorkUploadsPendingError as error:
        return JSONResponse(
            status_code=409,
            content=InspectionUploadsBlocked(
                code="inspection_work_uploads_pending",
                message_key="errors.inspectionWork.uploadsPending",
                params={
                    "count": str(len(error.jobs)),
                    "upload_ids": ",".join(job.upload_id for job in error.jobs),
                },
                jobs=error.jobs,
            ).model_dump(),
        )
    except InspectionWorkNotCompletedError:
        return error_response(
            409, "inspection_work_not_completed", "errors.inspectionWork.notCompleted"
        )
    except InspectionModeNotApplicableError:
        return error_response(
            422,
            "inspection_mode_not_applicable",
            "errors.inspectionWork.modeNotApplicable",
            field_path="mode",
        )
    except InspectionCopyPairInvalidError:
        return error_response(
            422,
            "inspection_copy_pair_invalid",
            "errors.inspectionWork.copyPairInvalid",
            field_path="source_target",
        )
    except InspectionCopyTargetOccupiedError:
        return error_response(
            409,
            "inspection_copy_target_occupied",
            "errors.inspectionWork.copyTargetOccupied",
            field_path="overwrite",
        )
    except InspectionWorkRevisionConflictError as error:
        return error_response(
            409,
            "inspection_work_revision_conflict",
            "errors.inspectionWork.revisionConflict",
            params={"expected": str(error.expected), "actual": str(error.actual)},
        )
    except InspectionWorkInvalidError as error:
        return error_response(
            422,
            "inspection_work_invalid",
            "errors.inspectionWork.invalid",
            field_path=error.issues[0].field_path if error.issues else None,
            issues=project_issues(error.issues),
        )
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
    except MaterialTooLargeError as error:
        return error_response(
            413,
            "material_too_large",
            "errors.inspectionWork.materialTooLarge",
            field_path="file",
            params={"kind": error.kind, "limit_bytes": str(error.limit_bytes)},
        )
    except MaterialDimensionsTooLargeError:
        return error_response(
            422,
            "material_dimensions_too_large",
            "errors.inspectionWork.materialDimensionsTooLarge",
            field_path="file",
        )
    except MaterialDescriptionInvalidError:
        return error_response(
            422,
            "material_description_invalid",
            "errors.inspectionWork.materialDescriptionInvalid",
            field_path="description",
        )
    except MaterialNotFoundError:
        return error_response(404, "material_not_found", "errors.inspectionWork.materialNotFound")
    except MaterialNotMissingError:
        return error_response(
            422,
            "material_not_missing",
            "errors.inspectionWork.materialNotMissing",
            field_path="material_id",
        )
    except MaterialInUseError as error:
        return error_response(
            409,
            "material_in_use",
            "errors.inspectionWork.materialInUse",
            field_path="material_id",
            params={"usages": ", ".join(error.usages)},
            issues=_usage_issues(error.usages),
        )
    except MaterialPurgeConfirmRequiredError:
        return error_response(
            422,
            "material_purge_confirm_required",
            "errors.inspectionWork.materialPurgeConfirmRequired",
            field_path="confirm",
        )
    except ScenarioDeleteConfirmRequiredError:
        return error_response(
            422,
            "scenario_delete_confirm_required",
            "errors.inspectionWork.scenarioDeleteConfirmRequired",
            field_path="confirm",
        )
    except MaterialCopySameTargetError:
        return error_response(
            422,
            "material_copy_same_target",
            "errors.inspectionWork.materialCopySameTarget",
            field_path="destination_target",
        )
    except MaterialCopySourceInvalidError:
        return error_response(
            422,
            "material_copy_source_missing",
            "errors.inspectionWork.materialCopySourceMissing",
            field_path="material_id",
        )
    except MaterialWriteError:
        return error_response(
            500, "material_write_failed", "errors.inspectionWork.materialWriteFailed"
        )


def build_inspection_work_router(service: InspectionWorkService) -> APIRouter:
    router = APIRouter(tags=["inspection-work"], responses=RESPONSES)

    @router.get("/inspection-work/workspace", response_model=InspectionWorkspaceResponse)
    def workspace(path: str) -> InspectionWorkspaceResponse | JSONResponse:
        return _run(lambda: service.workspace(path))

    @router.get(
        "/inspection-work/work",
        response_model=InspectionWorkResponse,
    )
    def read_work(
        path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.read_work(path, test_item_id, target))

    @router.put("/inspection-work/work", response_model=InspectionWorkResponse)
    def save_work(
        request: InspectionWorkSaveRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.save_work(request))

    @router.get(
        "/inspection-work/flow-problems",
        response_model=InspectionFlowProblemsResponse,
    )
    def flow_problems(
        path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionFlowProblemsResponse | JSONResponse:
        return _run(lambda: service.flow_problems(path, test_item_id, target))

    @router.post(
        "/inspection-work/complete",
        response_model=InspectionWorkResponse,
        responses={
            409: {"model": InspectionUploadsBlocked},
            422: {"model": InspectionCompletionBlocked},
        },
    )
    def complete_work(
        request: InspectionStatusCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.complete_work(request))

    @router.post("/inspection-work/reopen", response_model=InspectionWorkResponse)
    def reopen_work(
        request: InspectionStatusCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.reopen_work(request))

    @router.post("/inspection-work/scenario", response_model=InspectionWorkResponse)
    def add_scenario(
        request: InspectionCanvasCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_scenario(request))

    @router.post("/inspection-work/common-step", response_model=InspectionWorkResponse)
    def add_common_step(
        request: InspectionCanvasCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_common_step(request))

    @router.post("/inspection-work/scenario-step", response_model=InspectionWorkResponse)
    def add_scenario_step(
        request: InspectionCanvasCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_scenario_step(request))

    @router.post("/inspection-work/scenario-node", response_model=InspectionWorkResponse)
    def add_scenario_node(
        request: InspectionScenarioNodeRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_scenario_node(request))

    @router.delete("/inspection-work/scenario-node", response_model=InspectionWorkResponse)
    def delete_scenario_node(
        request: InspectionScenarioNodeDeleteRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.delete_scenario_node(request))

    @router.post("/inspection-work/scenario-connection", response_model=InspectionWorkResponse)
    def save_scenario_connection(
        request: InspectionScenarioConnectionRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.save_scenario_connection(request))

    @router.delete("/inspection-work/scenario-connection", response_model=InspectionWorkResponse)
    def delete_scenario_connection(
        request: InspectionScenarioConnectionDeleteRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.delete_scenario_connection(request))

    @router.post("/inspection-work/scenario-exclude", response_model=InspectionWorkResponse)
    def exclude_scenario(
        request: InspectionScenarioCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.exclude_scenario(request))

    @router.post("/inspection-work/scenario-order", response_model=InspectionWorkResponse)
    def reorder_scenarios(
        request: InspectionScenarioOrderRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.reorder_scenarios(request))

    @router.get(
        "/inspection-work/scenario-delete-impact",
        response_model=ScenarioDeleteImpact,
    )
    def scenario_delete_impact(
        path: str, test_item_id: str, target: WorkTarget, scenario_id: str
    ) -> ScenarioDeleteImpact | JSONResponse:
        return _run(lambda: service.scenario_delete_impact(path, test_item_id, target, scenario_id))

    @router.post("/inspection-work/scenario-delete", response_model=InspectionWorkResponse)
    def delete_scenario(
        request: InspectionScenarioDeleteRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.delete_scenario(request))

    @router.post("/inspection-work/scenario-restore", response_model=InspectionWorkResponse)
    def restore_scenario(
        request: InspectionScenarioCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.restore_scenario(request))

    @router.post("/inspection-work/decision-option", response_model=InspectionWorkResponse)
    def add_decision_option(
        request: InspectionScenarioOptionRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_decision_option(request))

    @router.delete("/inspection-work/decision-option", response_model=InspectionWorkResponse)
    def delete_decision_option(
        request: InspectionScenarioOptionDeleteRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.delete_decision_option(request))

    @router.post("/inspection-work/answer", response_model=InspectionWorkResponse)
    def answer_decision(
        request: InspectionAnswerRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.answer_decision(request))

    @router.post("/inspection-work/mode", response_model=InspectionTestItemNav)
    def switch_mode(
        request: InspectionModeSwitchRequest,
    ) -> InspectionTestItemNav | JSONResponse:
        return _run(lambda: service.switch_mode(request))

    @router.post("/inspection-work/structure-copy", response_model=InspectionWorkResponse)
    def copy_structure(
        request: InspectionStructureCopyRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.structure_copy(request))

    @router.get(
        "/inspection-work/structure-copy-impact",
        response_model=InspectionStructureCopyImpact,
    )
    def structure_copy_impact(
        path: str,
        test_item_id: str,
        source_target: WorkTarget,
        destination_target: WorkTarget,
    ) -> InspectionStructureCopyImpact | JSONResponse:
        return _run(
            lambda: service.structure_copy_impact(
                path, test_item_id, source_target, destination_target
            )
        )

    @router.get("/inspection-work/fields", response_model=InspectionFieldsResponse)
    def fields(
        path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionFieldsResponse | JSONResponse:
        return _run(lambda: service.fields(path, test_item_id, target))

    @router.post("/inspection-work/field", response_model=InspectionFieldsResponse)
    def create_common_field(
        request: InspectionFieldCreateRequest,
    ) -> InspectionFieldsResponse | JSONResponse:
        return _run(lambda: service.create_common_field(request))

    @router.patch("/inspection-work/field", response_model=InspectionFieldsResponse)
    def update_common_field(
        request: InspectionFieldUpdateRequest,
    ) -> InspectionFieldsResponse | JSONResponse:
        return _run(lambda: service.update_common_field(request))

    @router.delete("/inspection-work/field", response_model=InspectionFieldsResponse)
    def delete_common_field(
        request: InspectionFieldDeleteRequest,
    ) -> InspectionFieldsResponse | JSONResponse:
        return _run(lambda: service.delete_common_field(request))

    @router.post("/inspection-work/scenario-field", response_model=InspectionWorkResponse)
    def create_scenario_field(
        request: InspectionScenarioFieldCreateRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.create_scenario_field(request))

    @router.patch("/inspection-work/scenario-field", response_model=InspectionWorkResponse)
    def update_scenario_field(
        request: InspectionScenarioFieldUpdateRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.update_scenario_field(request))

    @router.delete("/inspection-work/scenario-field", response_model=InspectionWorkResponse)
    def delete_scenario_field(
        request: InspectionScenarioFieldDeleteRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.delete_scenario_field(request))

    @router.post("/inspection-work/figure-group", response_model=InspectionWorkResponse)
    def create_figure_group(
        request: InspectionFigureGroupCreateRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_figure_group(request))

    @router.delete("/inspection-work/figure-group", response_model=InspectionWorkResponse)
    def delete_figure_group(
        request: InspectionFigureGroupDeleteRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.delete_figure_group(request))

    @router.post("/inspection-work/figure-usage", response_model=InspectionWorkResponse)
    def create_figure_usage(
        request: InspectionFigureUsageCreateRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_figure_usage(request))

    @router.delete("/inspection-work/figure-usage", response_model=InspectionWorkResponse)
    def delete_figure_usage(
        request: InspectionFigureUsageDeleteRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.delete_figure_usage(request))

    @router.get(
        "/inspection-work/materials",
        response_model=InspectionMaterialListResponse,
    )
    def list_materials(
        path: str,
        test_item_id: str,
        target: WorkTarget,
        include_inactive: bool = False,
    ) -> InspectionMaterialListResponse | JSONResponse:
        return _run(lambda: service.list_materials(path, test_item_id, target, include_inactive))

    @router.post(
        "/inspection-work/materials/scan",
        response_model=InspectionMaterialListResponse,
    )
    def scan_materials(
        request: InspectionMaterialTargetRequest,
    ) -> InspectionMaterialListResponse | JSONResponse:
        return _run(
            lambda: service.scan_materials(request.path, request.test_item_id, request.target)
        )

    @router.post(
        "/inspection-work/materials/confirm-missing",
        response_model=InspectionMaterialRecord,
    )
    def confirm_material_missing(
        request: InspectionMaterialConfirmMissingRequest,
    ) -> InspectionMaterialRecord | JSONResponse:
        return _run(lambda: service.confirm_material_missing(request))

    @router.get(
        "/inspection-work/materials/trash",
        response_model=InspectionMaterialTrashListResponse,
    )
    def list_material_trash(
        path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionMaterialTrashListResponse | JSONResponse:
        return _run(lambda: service.list_material_trash(path, test_item_id, target))

    @router.post(
        "/inspection-work/materials/delete",
        response_model=MaterialTrashRecord,
    )
    def delete_material(
        request: InspectionMaterialDeleteRequest,
    ) -> MaterialTrashRecord | JSONResponse:
        return _run(lambda: service.delete_material(request))

    @router.post(
        "/inspection-work/materials/restore",
        response_model=InspectionMaterialRecord,
    )
    def restore_material(
        request: InspectionMaterialRestoreRequest,
    ) -> InspectionMaterialRecord | JSONResponse:
        return _run(lambda: service.restore_material(request))

    @router.post(
        "/inspection-work/materials/purge",
        response_model=MaterialTrashRecord,
    )
    def purge_material(
        request: InspectionMaterialPurgeRequest,
    ) -> MaterialTrashRecord | JSONResponse:
        return _run(lambda: service.purge_material(request))

    @router.post(
        "/inspection-work/materials/copy",
        response_model=InspectionMaterialRecord,
    )
    def copy_material(
        request: InspectionMaterialCopyRequest,
    ) -> InspectionMaterialRecord | JSONResponse:
        return _run(lambda: service.copy_material(request))

    @router.post(
        "/inspection-work/materials/upload",
        response_model=InspectionMaterialRecord,
        status_code=201,
    )
    def upload_material(
        path: Annotated[str, Form()],
        test_item_id: Annotated[str, Form()],
        target: Annotated[WorkTarget, Form()],
        file: Annotated[UploadFile, File()],
    ) -> InspectionMaterialRecord | JSONResponse:
        return _run(
            lambda: service.upload_material(
                path,
                test_item_id,
                target,
                file.filename or "",
                file.content_type or "",
                file.file,
            )
        )

    @router.patch(
        "/inspection-work/materials/description",
        response_model=InspectionMaterialRecord,
    )
    def update_material_description(
        request: InspectionMaterialDescriptionRequest,
    ) -> InspectionMaterialRecord | JSONResponse:
        return _run(lambda: service.update_material_description(request))

    @router.get("/inspection-work/materials/content", response_model=None)
    def material_content(
        request: Request,
        path: str,
        test_item_id: str,
        target: WorkTarget,
        material_id: str,
        variant: Literal["original", "display", "thumb"] = "display",
    ) -> Response | JSONResponse:
        outcome = _run(
            lambda: service.material_content(path, test_item_id, target, material_id, variant)
        )
        if isinstance(outcome, JSONResponse):
            return outcome
        served, kind, original_filename = outcome
        disposition = "attachment" if kind == "file" else "inline"
        return conditional_file_response(
            request,
            served.path,
            media_type=served.media_type,
            cache_control=cache_control_for(served),
            filename=original_filename or None,
            content_disposition_type=disposition,
        )

    return router
