"""Loopback contracts of the project-level upload centre (ticket 07)."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from uavshield.inspection_work.models import WorkTarget


class ProjectUploadJobResponse(BaseModel):
    """One local or external upload as the computer-side centre shows it."""

    upload_id: str
    test_item_id: str
    test_item_name: str
    target: WorkTarget
    # False once a mode switch disabled this work; the job still completes to
    # the destination it fixed when it was queued.
    target_active: bool
    original_filename: str
    size_bytes: int
    chunk_size: int
    confirmed_offset: int
    status: str
    # "local" or the temporary device id of one external page.
    source: str
    cancel_reason: str | None = None
    material_id: str | None = None
    # Only a committed photo has a derivative state: processing, done or failed.
    derived_status: str | None = None
    created_at: datetime
    expires_at: datetime


class ProjectUploadDestination(BaseModel):
    """One work whose inspector paused new external uploads."""

    test_item_id: str
    target: WorkTarget


class ProjectUploadJobsResponse(BaseModel):
    jobs: list[ProjectUploadJobResponse]
    paused_destinations: list[ProjectUploadDestination] = Field(
        default_factory=list[ProjectUploadDestination]
    )


class ProjectUploadReceivingResponse(BaseModel):
    test_item_id: str
    target: WorkTarget
    paused: bool


class ProjectUploadCancelRequest(BaseModel):
    reason: str | None = None


class ProjectUploadClearResponse(BaseModel):
    cleared: int
