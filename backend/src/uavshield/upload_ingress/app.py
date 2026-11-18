"""Second FastAPI application: the restricted external upload ingress.

This app is served on the LAN interface only while a project is open and
never registers the main backend's project, standards, settings, browse,
or download APIs.
"""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from uavshield import __version__
from uavshield.errors import (
    http_exception_response,
    not_found_response,
    validation_error_response,
)
from uavshield.inspection_work.service import InspectionWorkService
from uavshield.upload_ingress.events import UploadEventInbox
from uavshield.upload_ingress.router import UPLOAD_API_PREFIX, build_upload_ingress_router
from uavshield.upload_ingress.service import UploadIngressService
from uavshield.upload_ingress.sessions import UploadSessionRegistry


def build_upload_ingress_app(
    sessions: UploadSessionRegistry,
    inspection: InspectionWorkService,
    events: UploadEventInbox,
) -> FastAPI:
    app = FastAPI(
        title="UAVShield Upload Ingress",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.include_router(
        build_upload_ingress_router(UploadIngressService(sessions, inspection, events)),
        prefix=UPLOAD_API_PREFIX,
    )

    @app.api_route(
        f"{UPLOAD_API_PREFIX}/{{rest:path}}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        include_in_schema=False,
    )
    def unknown_upload_api(rest: str) -> JSONResponse:
        return not_found_response()

    @app.exception_handler(StarletteHTTPException)
    def handle_http_exception(_: object, exc: StarletteHTTPException) -> JSONResponse:
        return http_exception_response(exc.status_code)

    @app.exception_handler(RequestValidationError)
    def handle_validation_error(_: object, exc: RequestValidationError) -> JSONResponse:
        return validation_error_response(list(exc.errors()))

    return app
