"""Second FastAPI application: the restricted external upload ingress.

This app is served on the LAN interface only while a project is open and
never registers the main backend's project, standards, settings, browse,
or download APIs.
"""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from uavshield import __version__
from uavshield.errors import (
    frontend_not_built_response,
    http_exception_response,
    not_found_response,
    validation_error_response,
)
from uavshield.inspection_work.service import InspectionWorkService
from uavshield.upload_ingress.events import UploadEventInbox
from uavshield.upload_ingress.router import UPLOAD_API_PREFIX, build_upload_ingress_router
from uavshield.upload_ingress.service import UploadIngressService
from uavshield.upload_ingress.sessions import UploadSessionRegistry

UPLOAD_PAGE_PATHS = {"", "upload"}


def build_upload_ingress_app(
    sessions: UploadSessionRegistry,
    inspection: InspectionWorkService,
    events: UploadEventInbox,
    static_dir: Path | None = None,
) -> FastAPI:
    app = FastAPI(
        title="UAVShield Upload Ingress",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    router = build_upload_ingress_router(UploadIngressService(sessions, inspection, events))
    app.include_router(router, prefix=UPLOAD_API_PREFIX)
    app.state.upload_ingress_router = router

    @app.api_route(
        f"{UPLOAD_API_PREFIX}/{{rest:path}}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        include_in_schema=False,
    )
    def unknown_upload_api(rest: str) -> JSONResponse:
        return not_found_response()

    register_upload_page(app, static_dir)

    @app.exception_handler(StarletteHTTPException)
    def handle_http_exception(_: object, exc: StarletteHTTPException) -> JSONResponse:
        return http_exception_response(exc.status_code)

    @app.exception_handler(RequestValidationError)
    def handle_validation_error(_: object, exc: RequestValidationError) -> JSONResponse:
        return validation_error_response(list(exc.errors()))

    return app


def register_upload_page(app: FastAPI, static_dir: Path | None) -> None:
    """Serve the upload page shell, and nothing else, on the ingress origin.

    Only the upload page routes receive index.html: the main workspace SPA
    is never handed out over the LAN, and every other path stays a 404.
    """
    root = static_dir.resolve() if static_dir is not None else None
    assets = root / "assets" if root is not None else None
    if assets is not None and assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="upload-ingress-assets")

    @app.get("/{requested_path:path}", include_in_schema=False)
    def serve_upload_page(requested_path: str) -> Response:
        if requested_path.strip("/") not in UPLOAD_PAGE_PATHS:
            return not_found_response()
        if root is None or not (root / "index.html").is_file():
            return frontend_not_built_response()
        return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})
