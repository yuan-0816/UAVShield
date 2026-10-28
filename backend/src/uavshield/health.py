"""Health endpoint used by the frontend to report backend availability."""

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

from uavshield import __version__
from uavshield.errors import ApiError

router = APIRouter(tags=["health"], responses={500: {"model": ApiError}})


class HealthResponse(BaseModel):
    status: Literal["ok"]
    version: str


@router.get("/health")
def read_health() -> HealthResponse:
    return HealthResponse(status="ok", version=__version__)
