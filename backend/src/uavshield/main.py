"""FastAPI application factory."""

import os
from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from uavshield import __version__
from uavshield.errors import http_exception_response, not_found_response
from uavshield.frontend import register_frontend
from uavshield.health import router as health_router
from uavshield.settings import Settings, static_dir_from_environment


def create_app(static_dir: Path | str | None = None) -> FastAPI:
    app = FastAPI(
        title="UAVShield",
        version=__version__,
        openapi_url="/api/openapi.json",
        docs_url="/api/docs",
        redoc_url=None,
    )

    app.include_router(health_router, prefix="/api")

    @app.api_route(
        "/api/{rest:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        include_in_schema=False,
    )
    def unknown_api(rest: str) -> JSONResponse:
        return not_found_response()

    @app.exception_handler(StarletteHTTPException)
    def handle_http_exception(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        return http_exception_response(exc.status_code, exc.detail)

    resolved_static_dir = (
        Path(static_dir) if static_dir is not None else static_dir_from_environment()
    )
    register_frontend(app, resolved_static_dir)
    return app


def serve(settings: Settings, *, reload: bool = False) -> None:
    if settings.static_dir is not None:
        os.environ["UAVSHIELD_STATIC_DIR"] = str(settings.static_dir.resolve())
    uvicorn.run(
        "uavshield.main:create_app",
        factory=True,
        host=settings.host,
        port=settings.port,
        reload=reload,
        reload_dirs=[str(Path(__file__).parent)] if reload else None,
    )
