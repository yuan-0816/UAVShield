"""Contracts of the restricted external upload ingress."""

from __future__ import annotations

from pydantic import BaseModel

from uavshield.inspection_work.models import WorkTarget


class UploadDestination(BaseModel):
    """One test item the external page may upload to right now."""

    test_item_id: str
    name: str
    targets: list[WorkTarget]


class UploadDestinationsResponse(BaseModel):
    destinations: list[UploadDestination]


class ProjectUploadEvent(BaseModel):
    """One external upload as the loopback API replays it to the browser."""

    seq: int
    test_item_id: str
    test_item_name: str
    target: WorkTarget
    material_id: str
    kind: str


class ProjectUploadEventsResponse(BaseModel):
    cursor: int
    events: list[ProjectUploadEvent]


class ProjectUploadSessionResponse(BaseModel):
    url: str


class ProjectCloseRequest(BaseModel):
    path: str


class ProjectCloseResponse(BaseModel):
    path: str
    upload_session_revoked: bool
