"""Picker API models."""

from typing import Literal

from pydantic import BaseModel


class FolderPickResult(BaseModel):
    status: Literal["selected", "canceled"]
    path: str | None = None
