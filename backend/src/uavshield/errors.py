"""API error envelope shared by every endpoint."""

from typing import Any

from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field


class ApiError(BaseModel):
    code: str
    message_key: str
    field_path: str | None = None
    params: dict[str, str] = Field(default_factory=dict)


def error_response(
    status_code: int,
    code: str,
    message_key: str,
    *,
    field_path: str | None = None,
    params: dict[str, str] | None = None,
) -> JSONResponse:
    payload = ApiError(
        code=code,
        message_key=message_key,
        field_path=field_path,
        params=params or {},
    )
    return JSONResponse(status_code=status_code, content=payload.model_dump())


def not_found_response() -> JSONResponse:
    return error_response(404, "not_found", "errors.not_found")


def frontend_not_built_response() -> JSONResponse:
    return error_response(503, "frontend_not_built", "errors.frontend_not_built")


def http_exception_response(status_code: int, detail: Any) -> JSONResponse:
    return error_response(
        status_code,
        "http_error",
        "errors.http",
        params={"status": str(status_code)},
    )
