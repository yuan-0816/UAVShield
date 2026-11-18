"""Second FastAPI application: the restricted external upload ingress.

This app is served on the LAN interface only while a project is open and
never registers the main backend's project, standards, settings, browse,
or download APIs.
"""

from __future__ import annotations

from fastapi import FastAPI

from uavshield import __version__


def build_upload_ingress_app() -> FastAPI:
    return FastAPI(
        title="UAVShield Upload Ingress",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
