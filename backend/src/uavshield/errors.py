"""API error envelope shared by every endpoint."""

from typing import Any

from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field


class ApiIssue(BaseModel):
    field_path: str | None = None
    message_key: str
    params: dict[str, str] = Field(default_factory=dict)


class ApiError(BaseModel):
    code: str
    message_key: str
    field_path: str | None = None
    params: dict[str, str] = Field(default_factory=dict[str, str])
    issues: list[ApiIssue] = Field(default_factory=list[ApiIssue])


def error_response(
    status_code: int,
    code: str,
    message_key: str,
    *,
    field_path: str | None = None,
    params: dict[str, str] | None = None,
    issues: list[ApiIssue] | None = None,
) -> JSONResponse:
    payload = ApiError(
        code=code,
        message_key=message_key,
        field_path=field_path,
        params=params or {},
        issues=issues or [],
    )
    return JSONResponse(status_code=status_code, content=payload.model_dump())


def not_found_response() -> JSONResponse:
    return error_response(404, "not_found", "errors.notFound")


def frontend_not_built_response() -> JSONResponse:
    return error_response(503, "frontend_not_built", "errors.frontendNotBuilt")


def http_exception_response(status_code: int) -> JSONResponse:
    return error_response(
        status_code,
        "http_error",
        "errors.http",
        params={"status": str(status_code)},
    )


def validation_error_response(errors: list[dict[str, Any]]) -> JSONResponse:
    first_field = ".".join(str(part) for part in errors[0]["loc"][1:]) if errors else None
    return error_response(
        422,
        "validation_error",
        "errors.validation",
        field_path=first_field or None,
    )
