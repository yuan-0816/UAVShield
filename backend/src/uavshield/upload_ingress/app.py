"""Second FastAPI application: the restricted external upload ingress.

This app is served on the LAN interface only while a project is open and
never registers the main backend's project, standards, settings, browse,
or download APIs.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from uavshield import __version__
from uavshield.asyncio_quiet import install_connection_reset_filter
from uavshield.errors import (
    frontend_not_built_response,
    http_exception_response,
    not_found_response,
    validation_error_response,
)
from uavshield.inspection_work.service import InspectionWorkService
from uavshield.upload_ingress.jobs import UploadJobRegistry
from uavshield.upload_ingress.router import UPLOAD_API_PREFIX, build_upload_ingress_router
from uavshield.upload_ingress.service import UploadIngressService
from uavshield.upload_ingress.sessions import UploadSessionRegistry

UPLOAD_PAGE_PATHS = {"", "upload"}


@asynccontextmanager
async def ingress_lifespan(_: FastAPI):
    install_connection_reset_filter(asyncio.get_running_loop())
    yield


def build_upload_ingress_app(
    sessions: UploadSessionRegistry,
    inspection: InspectionWorkService,
    jobs: UploadJobRegistry,
    static_dir: Path | None = None,
    dev_server_url: str | None = None,
) -> FastAPI:
    app = FastAPI(
        title="UAVShield Upload Ingress",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=ingress_lifespan,
    )
    router = build_upload_ingress_router(UploadIngressService(sessions, inspection, jobs))
    app.include_router(router, prefix=UPLOAD_API_PREFIX)
    app.state.upload_ingress_router = router

    @app.api_route(
        f"{UPLOAD_API_PREFIX}/{{rest:path}}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        include_in_schema=False,
    )
    def unknown_upload_api(rest: str) -> JSONResponse:
        return not_found_response()

    register_upload_page(app, static_dir, dev_server_url)

    @app.exception_handler(StarletteHTTPException)
    def handle_http_exception(_: object, exc: StarletteHTTPException) -> JSONResponse:
        return http_exception_response(exc.status_code)

    @app.exception_handler(RequestValidationError)
    def handle_validation_error(_: object, exc: RequestValidationError) -> JSONResponse:
        return validation_error_response(list(exc.errors()))

    return app


def register_upload_page(app: FastAPI, static_dir: Path | None, dev_server_url: str | None) -> None:
    """Serve the upload page shell, and nothing else, on the ingress origin.

    Only the upload page routes receive index.html: the main workspace SPA
    is never handed out over the LAN, and every other path stays a 404. In
    development without a built dist the page shell loads the upload route
    from the Vite dev server instead of failing with frontend_not_built.
    """
    root = static_dir.resolve() if static_dir is not None else None
    assets = root / "assets" if root is not None else None
    if assets is not None and assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="upload-ingress-assets")

    @app.get("/{requested_path:path}", include_in_schema=False)
    def serve_upload_page(requested_path: str) -> Response:
        if requested_path.strip("/") not in UPLOAD_PAGE_PATHS:
            return not_found_response()
        if root is not None and (root / "index.html").is_file():
            return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})
        if root is None and dev_server_url is not None:
            return Response(
                content=dev_upload_page(dev_server_url),
                media_type="text/html",
                headers={"Cache-Control": "no-cache"},
            )
        return frontend_not_built_response()


def dev_upload_page(dev_server_url: str) -> str:
    """Minimal shell that mounts the React upload route from Vite.

    The shell is only a mount point: the page's own translated heading comes
    from the frontend, so the backend keeps no second copy of UI wording.
    Vite's React plugin also requires its refresh preamble before the app
    module; without it the page stays blank with "can't detect preamble".
    """
    base = dev_server_url.rstrip("/")
    preamble = (
        '<script type="module">'
        f'import RefreshRuntime from "{base}/@react-refresh";'
        "RefreshRuntime.injectIntoGlobalHook(window);"
        "window.$RefreshReg$ = () => {};"
        "window.$RefreshSig$ = () => (type) => type;"
        "window.__vite_plugin_react_preamble_installed__ = true;"
        "</script>"
    )
    return (
        '<!doctype html><html lang="zh-Hant-TW"><head><meta charset="UTF-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1.0">'
        "<title>UAVShield Upload</title></head><body><div id='root'></div>"
        f"{preamble}"
        f'<script type="module" src="{base}/@vite/client"></script>'
        f'<script type="module" src="{base}/src/main.tsx"></script>'
        "</body></html>"
    )
