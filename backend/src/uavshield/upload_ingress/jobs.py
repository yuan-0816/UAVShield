"""Project-scoped resumable upload jobs of the restricted ingress.

A job fixes its destination, size, fingerprint and chunk size when it is
created. Chunks are appended under the job's own lock, so a long transfer
never holds the project lock; only the final material registration does.
Everything is process memory plus one temporary file inside the project:
closing the project, switching projects, or ending the process discards the
unfinished chunks.
"""

from __future__ import annotations

import contextlib
import os
import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path

from uavshield.inspection_work.material_storage import MaterialStorage, MaterialWriteError
from uavshield.inspection_work.models import WorkTarget

CHUNK_SIZE_BYTES = 1024 * 1024
JOB_TTL = timedelta(hours=24)

PENDING = "pending"
UPLOADING = "uploading"
READY = "ready"
VERIFYING = "verifying"
COMPLETED = "completed"
CANCELLED = "cancelled"
FAILED = "failed"
PAUSED = "paused"

UNFINISHED_STATUSES = {PENDING, UPLOADING, READY, VERIFYING, PAUSED}
RESUMABLE_STATUSES = {PENDING, UPLOADING, PAUSED}


class UploadJobNotFoundError(Exception):
    """The addressed job does not exist for this project session."""


class UploadJobExpiredError(Exception):
    """The job outlived its retention window and its chunks were discarded."""


class UploadOffsetConflictError(Exception):
    def __init__(self, expected_offset: int) -> None:
        super().__init__("upload chunk offset does not match confirmed progress")
        self.expected_offset = expected_offset


class UploadChunkConflictError(Exception):
    """A replayed chunk overlaps confirmed bytes with different content."""


class UploadNotReadyError(Exception):
    def __init__(self, confirmed_offset: int, size_bytes: int) -> None:
        super().__init__("upload is not fully transferred")
        self.confirmed_offset = confirmed_offset
        self.size_bytes = size_bytes


class UploadFileMismatchError(Exception):
    """The reselected file has a different size or content fingerprint."""


class UploadJobStateError(Exception):
    """The job cannot perform this transition in its current state."""


@dataclass
class UploadJob:
    upload_id: str
    project_path: str
    project_id: str
    test_item_id: str
    target: WorkTarget
    original_filename: str
    content_type: str
    size_bytes: int
    fingerprint: str
    chunk_size: int
    staged_path: Path
    confirmed_offset: int = 0
    status: str = PENDING
    cancel_reason: str | None = None
    created_at: datetime = field(default_factory=datetime.now)
    updated_at: datetime = field(default_factory=datetime.now)
    expires_at: datetime = field(default_factory=lambda: datetime.now() + JOB_TTL)
    head: bytes = b""
    lock: threading.RLock = field(default_factory=threading.RLock, repr=False)


class UploadJobRegistry:
    """All resumable jobs of the currently opened project."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, UploadJob] = {}

    def create(
        self,
        project_path: str,
        project_id: str,
        test_item_id: str,
        target: WorkTarget,
        filename: str,
        content_type: str,
        size_bytes: int,
        fingerprint: str,
    ) -> UploadJob:
        if size_bytes <= 0:
            raise UploadJobStateError
        storage = MaterialStorage(Path(project_path))
        storage.ensure_upload_job_dir()
        upload_id = uuid.uuid4().hex
        staged_path = storage.upload_job_path(upload_id)
        try:
            staged_path.touch()
        except OSError as error:
            raise MaterialWriteError from error
        job = UploadJob(
            upload_id=upload_id,
            project_path=project_path,
            project_id=project_id,
            test_item_id=test_item_id,
            target=target,
            original_filename=Path(filename.replace("\\", "/")).name,
            content_type=content_type,
            size_bytes=size_bytes,
            fingerprint=fingerprint,
            chunk_size=CHUNK_SIZE_BYTES,
            staged_path=staged_path,
        )
        with self._lock:
            self._jobs[upload_id] = job
        return job

    def get(self, project_path: str, upload_id: str) -> UploadJob:
        with self._lock:
            job = self._jobs.get(upload_id)
        if job is None or job.project_path != project_path:
            raise UploadJobNotFoundError
        self._require_live(job)
        return job

    def list_for_project(self, project_path: str) -> list[UploadJob]:
        with self._lock:
            jobs = [job for job in self._jobs.values() if job.project_path == project_path]
        live: list[UploadJob] = []
        for job in jobs:
            try:
                self._require_live(job)
            except UploadJobExpiredError:
                continue
            live.append(job)
        return sorted(live, key=lambda job: job.created_at)

    def _require_live(self, job: UploadJob) -> None:
        if datetime.now() >= job.expires_at and job.status in UNFINISHED_STATUSES:
            self._discard(job)
            raise UploadJobExpiredError

    def write_chunk(self, job: UploadJob, offset: int, data: bytes) -> UploadJob:
        with job.lock:
            self._require_live(job)
            if job.status not in RESUMABLE_STATUSES | {READY}:
                raise UploadJobStateError
            if offset > job.confirmed_offset:
                raise UploadOffsetConflictError(job.confirmed_offset)
            if offset < job.confirmed_offset:
                self._verify_replay(job, offset, data)
                return job
            if job.confirmed_offset + len(data) > job.size_bytes:
                raise UploadOffsetConflictError(job.confirmed_offset)
            try:
                with job.staged_path.open("ab") as handle:
                    handle.write(data)
                    handle.flush()
                    os.fsync(handle.fileno())
            except OSError as error:
                raise MaterialWriteError from error
            if len(job.head) < 64:
                job.head += data[: 64 - len(job.head)]
            job.confirmed_offset += len(data)
            job.updated_at = datetime.now()
            job.status = READY if job.confirmed_offset == job.size_bytes else UPLOADING
            return job

    @staticmethod
    def _verify_replay(job: UploadJob, offset: int, data: bytes) -> None:
        """A repeated chunk must match the bytes already confirmed."""
        end = offset + len(data)
        if end > job.confirmed_offset:
            raise UploadOffsetConflictError(job.confirmed_offset)
        try:
            with job.staged_path.open("rb") as handle:
                handle.seek(offset)
                existing = handle.read(len(data))
        except OSError as error:
            raise MaterialWriteError from error
        if existing != data:
            raise UploadChunkConflictError

    def verify_reselected(self, job: UploadJob, size_bytes: int, fingerprint: str) -> UploadJob:
        with job.lock:
            self._require_live(job)
            if job.status not in RESUMABLE_STATUSES | {READY}:
                raise UploadJobStateError
            if job.size_bytes != size_bytes or job.fingerprint != fingerprint:
                raise UploadFileMismatchError
            job.updated_at = datetime.now()
            return job

    def mark_verifying(self, job: UploadJob) -> None:
        with job.lock:
            self._require_live(job)
            if job.confirmed_offset != job.size_bytes:
                raise UploadNotReadyError(job.confirmed_offset, job.size_bytes)
            if job.status == COMPLETED:
                raise UploadJobStateError
            job.status = VERIFYING
            job.updated_at = datetime.now()

    def mark_completed(self, job: UploadJob) -> None:
        with job.lock:
            job.status = COMPLETED
            job.updated_at = datetime.now()
        self._remove_staged(job)

    def restore_ready(self, job: UploadJob) -> None:
        with job.lock:
            if job.status == VERIFYING:
                job.status = READY
                job.updated_at = datetime.now()

    def mark_failed(self, job: UploadJob) -> None:
        with job.lock:
            job.status = FAILED
            job.updated_at = datetime.now()

    def pause(self, job: UploadJob) -> UploadJob:
        """Stop accepting new progress without discarding confirmed chunks."""
        with job.lock:
            self._require_live(job)
            if job.status not in (PENDING, UPLOADING):
                raise UploadJobStateError
            job.status = PAUSED
            job.updated_at = datetime.now()
            return job

    def resume(self, job: UploadJob) -> UploadJob:
        """Return a paused job to the state its confirmed progress implies."""
        with job.lock:
            self._require_live(job)
            if job.status != PAUSED:
                raise UploadJobStateError
            if job.confirmed_offset == job.size_bytes:
                job.status = READY
            elif job.confirmed_offset == 0:
                job.status = PENDING
            else:
                job.status = UPLOADING
            job.updated_at = datetime.now()
            return job

    def cancel(self, job: UploadJob, reason: str | None = None) -> None:
        with job.lock:
            if job.status == COMPLETED:
                raise UploadJobStateError
            job.status = CANCELLED
            job.cancel_reason = reason
            job.updated_at = datetime.now()
        self._remove_staged(job)

    def cancel_project(self, project_path: str) -> None:
        with self._lock:
            jobs = [job for job in self._jobs.values() if job.project_path == project_path]
        for job in jobs:
            self._discard(job)

    def _discard(self, job: UploadJob) -> None:
        with job.lock:
            if job.status not in (COMPLETED, CANCELLED):
                job.status = CANCELLED
        self._remove_staged(job)

    @staticmethod
    def _remove_staged(job: UploadJob) -> None:
        with contextlib.suppress(OSError):
            job.staged_path.unlink(missing_ok=True)
