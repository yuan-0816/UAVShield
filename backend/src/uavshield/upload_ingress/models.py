"""Contracts of the restricted external upload ingress."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel

from uavshield.inspection_work.models import WorkTarget


class UploadDestination(BaseModel):
    """One test item the external page may upload to right now."""

    test_item_id: str
    name: str
    targets: list[WorkTarget]


class UploadJobResponse(BaseModel):
    """Progress and fixed destination of one resumable upload job."""

    upload_id: str
    test_item_id: str
    target: WorkTarget
    original_filename: str
    size_bytes: int
    chunk_size: int
    confirmed_offset: int
    status: str
    expires_at: datetime
    cancel_reason: str | None = None


class UploadJobsResponse(BaseModel):
    jobs: list[UploadJobResponse]


class UploadReselectRequest(BaseModel):
    size_bytes: int
    fingerprint: str


class UploadCancelRequest(BaseModel):
    reason: str | None = None


class UploadDestinationsResponse(BaseModel):
    """The display name of the open project plus the currently uploadable items."""

    project_name: str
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


class ProjectUploadSessionAddress(BaseModel):
    """One address the external page can be reached at."""

    address: str
    url: str | None
    available: bool


class ProjectUploadSessionResponse(BaseModel):
    project_id: str
    project_name: str
    addresses: list[ProjectUploadSessionAddress]


class ProjectCloseRequest(BaseModel):
    path: str


class ProjectCloseResponse(BaseModel):
    path: str
    upload_session_revoked: bool
