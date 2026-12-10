"""Helpers that upload through the resumable job contract in tests."""

from __future__ import annotations

import hashlib
from typing import Any

from fastapi.testclient import TestClient


def fingerprint(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def _finish_job(
    client: TestClient,
    create_path: str,
    params: dict[str, str],
    headers: dict[str, str],
    content: bytes,
    created: Any,
) -> Any:
    job = created.json()
    chunk_size = int(job["chunk_size"])
    offset = 0
    while offset < len(content):
        response = client.put(
            f"{create_path}/{job['upload_id']}/chunks",
            params={**params, "offset": str(offset)},
            headers={**headers, "Content-Type": "application/octet-stream"},
            content=content[offset : offset + chunk_size],
        )
        if response.status_code != 200:
            return response
        offset = int(response.json()["confirmed_offset"])
    return client.post(
        f"{create_path}/{job['upload_id']}/complete",
        params=params,
        headers=headers,
    )


def upload_local_file(
    client: TestClient,
    project: Any,
    file_name: str,
    content: bytes,
    content_type: str,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    """Create, transfer and commit one local job; return the final response."""
    base = "/api/inspection-work/material-uploads"
    params = {"path": str(project)}
    created = client.post(
        base,
        params=params,
        json={
            "test_item_id": test_item_id,
            "target": target,
            "filename": file_name,
            "content_type": content_type,
            "size_bytes": len(content),
            "fingerprint": fingerprint(content),
        },
    )
    if created.status_code != 201:
        return created
    return _finish_job(client, base, params, {}, content, created)


def upload_ingress_file(
    harness: Any,
    token: str,
    file_name: str,
    content: bytes,
    content_type: str,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    """Create, transfer and commit one external job; return the final response."""
    base = "/upload/api/uploads"
    headers = {"X-Upload-Token": token}
    created = harness.ingress.post(
        base,
        headers=headers,
        data={
            "test_item_id": test_item_id,
            "target": target,
            "filename": file_name,
            "content_type": content_type,
            "size_bytes": str(len(content)),
            "fingerprint": fingerprint(content),
        },
    )
    if created.status_code != 201:
        return created
    return _finish_job(harness.ingress, base, {}, headers, content, created)
