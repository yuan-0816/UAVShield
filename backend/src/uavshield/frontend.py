"""Serve the built frontend from the same origin as the API."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from uavshield.errors import frontend_not_built_response, not_found_response


def register_frontend(app: FastAPI, static_dir: Path | None) -> None:
    root = static_dir.resolve() if static_dir is not None else None
    assets = root / "assets" if root is not None else None
    if assets is not None and assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{requested_path:path}", include_in_schema=False)
    def serve_frontend(requested_path: str) -> Response:
        if root is None or not (root / "index.html").is_file():
            return frontend_not_built_response()

        candidate = (root / requested_path).resolve()
        if not candidate.is_relative_to(root):
            return not_found_response()
        if candidate.is_file():
            return FileResponse(candidate)
        if Path(requested_path).suffix:
            return not_found_response()

        return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})
