"""FastAPI application factory."""

from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from uavshield import __version__
from uavshield.errors import (
    http_exception_response,
    not_found_response,
    validation_error_response,
)
from uavshield.frontend import register_frontend
from uavshield.health import router as health_router
from uavshield.project_information.repository import ProjectInfoRepository
from uavshield.project_information.router import build_project_information_router
from uavshield.settings import (
    LOOPBACK_HOST,
    Settings,
    data_dir_from_environment,
    static_dir_from_environment,
)
from uavshield.standards.repository import StandardsRepository
from uavshield.standards.router import build_standards_router

GRACEFUL_SHUTDOWN_SECONDS = 5


def create_app(static_dir: Path | str | None = None, data_dir: Path | str | None = None) -> FastAPI:
    app = FastAPI(
        title="UAVShield",
        version=__version__,
        openapi_url="/api/openapi.json",
        docs_url="/api/docs",
        redoc_url=None,
    )

    app.include_router(health_router, prefix="/api")

    resolved_data_dir = Path(data_dir) if data_dir is not None else data_dir_from_environment()
    app.include_router(
        build_standards_router(StandardsRepository(resolved_data_dir)), prefix="/api"
    )
    app.include_router(
        build_project_information_router(ProjectInfoRepository(resolved_data_dir)),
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
    register_frontend(app, resolved_static_dir)
    return app


def serve(settings: Settings, *, reload: bool = False) -> None:
    uvicorn.run(
        "uavshield.main:create_app",
        factory=True,
        host=LOOPBACK_HOST,
        port=settings.port,
        reload=reload,
        reload_dirs=[str(Path(__file__).parent)] if reload else None,
        timeout_graceful_shutdown=GRACEFUL_SHUTDOWN_SECONDS,
    )
