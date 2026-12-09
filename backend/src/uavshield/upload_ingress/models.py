"""Contracts of the restricted external upload ingress."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from pydantic import BaseModel

from uavshield.inspection_work.models import WorkTarget

if TYPE_CHECKING:
    from uavshield.upload_ingress.jobs import UploadJob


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


def upload_job_response(job: UploadJob) -> UploadJobResponse:
    """The one HTTP projection shared by the ingress and the local API."""
    return UploadJobResponse(
        upload_id=job.upload_id,
        test_item_id=job.test_item_id,
        target=job.target,
        original_filename=job.original_filename,
        size_bytes=job.size_bytes,
        chunk_size=job.chunk_size,
        confirmed_offset=job.confirmed_offset,
        status=job.status,
        expires_at=job.expires_at,
        cancel_reason=job.cancel_reason,
    )


class UploadReselectRequest(BaseModel):
    size_bytes: int
    fingerprint: str


class UploadCancelRequest(BaseModel):
    reason: str | None = None


class UploadDestinationsResponse(BaseModel):
    """The display name of the open project plus the currently uploadable items."""

    project_name: str
    destinations: list[UploadDestination]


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
