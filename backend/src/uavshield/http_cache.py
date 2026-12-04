"""Conditional and cacheable file responses for image content endpoints.

Thumbnails and display copies are immutable for a version, so a versioned URL
may be cached for a year. Originals still change in place when a photo is
replaced, so they always revalidate. Both policies share the same ETag and
Last-Modified handling so a client can send either conditional header.
"""

from __future__ import annotations

from email.utils import formatdate, parsedate_to_datetime
from pathlib import Path

from fastapi.responses import FileResponse, Response
from starlette.requests import Request

from uavshield.image_pipeline import content_version

LONG_LIVED_CACHE_CONTROL = "public, max-age=31536000, immutable"
REVALIDATE_CACHE_CONTROL = "no-cache"


def _strip_weak(tag: str) -> str:
    value = tag.strip()
    if value.startswith("W/"):
        value = value[2:]
    return value


def _etag_matches(if_none_match: str, etag: str) -> bool:
    for candidate in if_none_match.split(","):
        candidate = candidate.strip()
        if candidate == "*":
            return True
        if _strip_weak(candidate) == _strip_weak(etag):
            return True
    return False


def _modified_since_matches(header: str, mtime: float) -> bool:
    try:
        timestamp = parsedate_to_datetime(header).timestamp()
    except TypeError, ValueError, IndexError, OverflowError:
        return False
    return int(mtime) <= int(timestamp)


def _not_modified(request: Request, etag: str, mtime: float) -> bool:
    if_none_match = request.headers.get("if-none-match")
    if if_none_match is not None:
        return _etag_matches(if_none_match, etag)
    if_modified_since = request.headers.get("if-modified-since")
    if if_modified_since is not None:
        return _modified_since_matches(if_modified_since, mtime)
    return False


def conditional_file_response(
    request: Request,
    path: Path,
    *,
    media_type: str,
    cache_control: str,
    filename: str | None = None,
    content_disposition_type: str = "inline",
) -> Response:
    """Serve a file with an ETag and honor If-None-Match / If-Modified-Since.

    A conditional hit returns 304 with the same validators and no body, so the
    browser reuses its cached bytes instead of transferring the file again.
    """
    stat_result = path.stat()
    etag = f'"{content_version(path) or ""}"'
    last_modified = formatdate(stat_result.st_mtime, usegmt=True)
    headers = {
        "etag": etag,
        "last-modified": last_modified,
        "cache-control": cache_control,
    }
    if _not_modified(request, etag, stat_result.st_mtime):
        return Response(status_code=304, headers=headers)
    response = FileResponse(
        path,
        media_type=media_type,
        filename=filename,
        content_disposition_type=content_disposition_type,
    )
    response.headers.update(headers)
    return response
