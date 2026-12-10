"""FastAPI application factory."""

import asyncio
import os
from collections.abc import Callable
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from uavshield import __version__
from uavshield.asyncio_quiet import install_connection_reset_filter
from uavshield.declaration_template.approval import TemplateApprovalRepository
from uavshield.declaration_template.repository import DeclarationTemplateRepository
from uavshield.declaration_template.router import build_declaration_template_router
from uavshield.declaration_template.service import DeclarationTemplateService
from uavshield.errors import (
    http_exception_response,
    not_found_response,
    validation_error_response,
)
from uavshield.frontend import register_frontend
from uavshield.health import router as health_router
from uavshield.inspection_tools.project_tools import ProjectToolsService
from uavshield.inspection_tools.repository import InspectionToolsRepository
from uavshield.inspection_tools.router import build_inspection_tools_router
from uavshield.inspection_tools.service import InspectionToolsService
from uavshield.inspection_work.router import build_inspection_work_router
from uavshield.inspection_work.service import InspectionWorkService
from uavshield.material_uploads.router import build_material_uploads_router
from uavshield.material_uploads.service import MaterialUploadService
from uavshield.picker.router import build_picker_router
from uavshield.picker.service import PickerService
from uavshield.project_information.repository import ProjectInfoRepository
from uavshield.project_information.router import build_project_information_router
from uavshield.projects.router import build_projects_router
from uavshield.projects.service import ProjectService
from uavshield.settings import (
    LOOPBACK_HOST,
    Settings,
    data_dir_from_environment,
    ingress_port_from_environment,
    static_dir_from_environment,
)
from uavshield.standards.repository import StandardsRepository
from uavshield.standards.router import build_standards_router
from uavshield.upload_center.router import build_project_upload_center_router
from uavshield.upload_center.service import ProjectUploadCenterService
from uavshield.upload_ingress import (
    IngressListener,
    UploadSessionRegistry,
    build_upload_ingress_app,
)
from uavshield.upload_ingress.jobs import UploadJobRegistry
from uavshield.upload_ingress.listener import ThreadedIngressListener, ingress_hosts
from uavshield.upload_ingress.sleep import SleepInhibitor

GRACEFUL_SHUTDOWN_SECONDS = 5
DEFAULT_DEV_SERVER_URL = "http://127.0.0.1:5173"


@asynccontextmanager
async def app_lifespan(_: FastAPI):
    install_connection_reset_filter(asyncio.get_running_loop())
    yield


def create_app(
    static_dir: Path | str | None = None,
    data_dir: Path | str | None = None,
    picker_dialog_runner: Callable[[], dict[str, str | None]] | None = None,
    docx_dialog_runner: Callable[[], dict[str, str | None]] | None = None,
    ingress_listener_factory: Callable[[FastAPI], IngressListener] | None = None,
    sleep_inhibitor: SleepInhibitor | None = None,
    dev_server_url: str | None = None,
) -> FastAPI:
    picker_service = PickerService(
        dialog_runner=picker_dialog_runner, docx_dialog_runner=docx_dialog_runner
    )

    app = FastAPI(
        title="UAVShield",
        version=__version__,
        openapi_url="/api/openapi.json",
        docs_url="/api/docs",
        redoc_url=None,
        lifespan=app_lifespan,
    )
    app.state.picker_service = picker_service

    app.include_router(health_router, prefix="/api")

    resolved_data_dir = Path(data_dir) if data_dir is not None else data_dir_from_environment()
    upload_jobs = UploadJobRegistry()
    app.state.upload_jobs = upload_jobs
    upload_sessions = UploadSessionRegistry(sleep_inhibitor, on_revoke=upload_jobs.cancel_project)
    standards_repository = StandardsRepository(resolved_data_dir)
    inspection_tools_service = InspectionToolsService(
        InspectionToolsRepository(resolved_data_dir), standards_repository
    )
    standards_repository.set_draft_validator(inspection_tools_service.validate_draft_links)
    catalog_repository = ProjectInfoRepository(resolved_data_dir)
    app.include_router(build_standards_router(standards_repository), prefix="/api")
    app.include_router(
        build_inspection_tools_router(
            inspection_tools_service,
            ProjectToolsService(inspection_tools_service, standards_repository),
        ),
        prefix="/api",
    )
    app.include_router(
        build_project_information_router(catalog_repository),
        prefix="/api",
    )
    app.include_router(build_picker_router(picker_service), prefix="/api")
    app.include_router(
        build_declaration_template_router(
            DeclarationTemplateService(
                DeclarationTemplateRepository(resolved_data_dir),
                catalog_repository,
                TemplateApprovalRepository(resolved_data_dir),
            )
        ),
        prefix="/api",
    )
    app.include_router(
        build_projects_router(
            ProjectService(standards_repository, catalog_repository, inspection_tools_service),
            upload_sessions,
            upload_jobs,
        ),
        prefix="/api",
    )
    inspection_work_service = InspectionWorkService(
        standards_repository, completion_guard=upload_jobs.completion_guard
    )
    app.include_router(
        build_inspection_work_router(inspection_work_service),
        prefix="/api",
    )
    app.include_router(
        build_material_uploads_router(MaterialUploadService(inspection_work_service, upload_jobs)),
        prefix="/api",
    )
    app.include_router(
        build_project_upload_center_router(
            ProjectUploadCenterService(inspection_work_service, upload_jobs)
        ),
        prefix="/api",
    )

    @app.api_route(
        "/api/{rest:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        include_in_schema=False,
    )
    def unknown_api(rest: str) -> JSONResponse:
        return not_found_response()

    @app.exception_handler(StarletteHTTPException)
    def handle_http_exception(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        return http_exception_response(exc.status_code)

    @app.exception_handler(RequestValidationError)
    def handle_validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        return validation_error_response(list(exc.errors()))

    resolved_static_dir = (
        Path(static_dir) if static_dir is not None else static_dir_from_environment()
    )
    resolved_dev_server_url = (
        None
        if resolved_static_dir is not None
        else dev_server_url or os.environ.get("UAVSHIELD_DEV_SERVER_URL") or DEFAULT_DEV_SERVER_URL
    )
    register_frontend(app, resolved_static_dir)

    ingress_app = build_upload_ingress_app(
        upload_sessions,
        inspection_work_service,
        upload_jobs,
        resolved_static_dir,
        resolved_dev_server_url,
    )
    if ingress_listener_factory is not None:
        upload_sessions.attach_listener(ingress_listener_factory(ingress_app))
    app.state.upload_ingress_app = ingress_app
    app.state.upload_ingress_router = ingress_app.state.upload_ingress_router
    app.state.upload_sessions = upload_sessions
    app.state.upload_jobs = upload_jobs
    return app


def create_app_with_ingress() -> FastAPI:
    """Uvicorn factory that also runs the restricted LAN upload ingress."""

    port = ingress_port_from_environment()

    def listener_factory(app: FastAPI) -> IngressListener:
        return ThreadedIngressListener(ingress_hosts(), port, app)

    return create_app(ingress_listener_factory=listener_factory)


def serve(settings: Settings, *, reload: bool = False) -> None:
    # The reload child process re-imports this module, so the ingress port
    # travels through the environment instead of a function argument.
    # ADR-0035: an explicitly set UAVSHIELD_INGRESS_PORT overrides the
    # derived default; only an absent variable is filled with main + 1.
    if "UAVSHIELD_INGRESS_PORT" not in os.environ:
        os.environ["UAVSHIELD_INGRESS_PORT"] = str(settings.port + 1)
    uvicorn.run(
        "uavshield.main:create_app_with_ingress",
        factory=True,
        host=LOOPBACK_HOST,
        port=settings.port,
        workers=1,
        reload=reload,
        reload_dirs=[str(Path(__file__).parent)] if reload else None,
        timeout_graceful_shutdown=GRACEFUL_SHUTDOWN_SECONDS,
    )
