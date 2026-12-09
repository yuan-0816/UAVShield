"""Contracts of the loopback local material upload API."""

from pydantic import BaseModel

from uavshield.inspection_work.models import WorkTarget


class MaterialUploadCreateRequest(BaseModel):
    """One locally queued file with the destination fixed at queue time."""

    test_item_id: str
    target: WorkTarget
    filename: str
    content_type: str = ""
    size_bytes: int
    fingerprint: str = ""
