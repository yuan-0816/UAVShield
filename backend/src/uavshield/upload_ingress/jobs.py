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
from collections.abc import Generator
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path

from uavshield.inspection_work.material_storage import (
    MaterialStorage,
    MaterialTooLargeError,
    MaterialWriteError,
    declared_material_kind,
    size_limit,
)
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
EXPIRED = "expired"

# Jobs whose temporary chunks can still be used: expiry discards them.
EXPIRABLE_STATUSES = {PENDING, UPLOADING, READY, VERIFYING, PAUSED, FAILED}
# Finished records the inspector may clear from the upload centre.
CLEARABLE_STATUSES = {COMPLETED, CANCELLED, FAILED}
LISTED_STATUSES = EXPIRABLE_STATUSES | {COMPLETED, CANCELLED}
# A reselected file may be verified against the job's fixed identity.
RESELECTABLE_STATUSES = {PENDING, UPLOADING, PAUSED, FAILED}
# Only an active job accepts new bytes; a paused job waits for an explicit
# resume instead of silently continuing as if it were still uploading.
WRITABLE_STATUSES = {PENDING, UPLOADING, FAILED, READY}
# These jobs still need the destination work to stay open: waiting,
# transferring, paused (standby or offline), waiting for a reselected file,
# fully transferred but not committed, and the final commit itself.
BLOCKING_STATUSES = {PENDING, UPLOADING, READY, VERIFYING, PAUSED}

LOCAL_SOURCE = "local"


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


class UploadDestinationPausedError(Exception):
    """The inspector paused new external uploads for this destination."""


@dataclass
class UploadJob:
    upload_id: str
    project_path: str
    test_item_id: str
    target: WorkTarget
    original_filename: str
    content_type: str
    size_bytes: int
    fingerprint: str
    chunk_size: int
    staged_path: Path
    source: str = LOCAL_SOURCE
    confirmed_offset: int = 0
    status: str = PENDING
    cancel_reason: str | None = None
    material_id: str | None = None
    material_kind: str | None = None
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
        # One gate serializes job creation with the completion check, so a
        # destination cannot gain work between the check and the save.
        self._gate = threading.Lock()
        self._paused_destinations: set[tuple[str, str, WorkTarget]] = set()

    def create(
        self,
        project_path: str,
        test_item_id: str,
        target: WorkTarget,
        filename: str,
        content_type: str,
        size_bytes: int,
        fingerprint: str,
        source: str = LOCAL_SOURCE,
    ) -> UploadJob:
        if size_bytes <= 0:
            raise UploadJobStateError
        # The declared name and content type decide the bucket before a byte
        # moves, so a job over its limit fails here instead of after a long
        # transfer. The final commit reclassifies by actual content.
        kind = declared_material_kind(filename, content_type)
        limit = size_limit(kind)
        if size_bytes > limit:
            raise MaterialTooLargeError(limit, kind)
        # The pause check and the insert share the completion gate: a job is
        # either visible to a completion check or refused before it exists.
        with self._gate:
            if (
                source != LOCAL_SOURCE
                and self._destination_key(project_path, test_item_id, target)
                in self._paused_destinations
            ):
                raise UploadDestinationPausedError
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
                test_item_id=test_item_id,
                target=target,
                original_filename=Path(filename.replace("\\", "/")).name,
                content_type=content_type,
                size_bytes=size_bytes,
                fingerprint=fingerprint,
                chunk_size=CHUNK_SIZE_BYTES,
                staged_path=staged_path,
                source=source,
            )
            with self._lock:
                self._jobs[upload_id] = job
        return job

    @staticmethod
    def _destination_key(
        project_path: str, test_item_id: str, target: WorkTarget
    ) -> tuple[str, str, WorkTarget]:
        return (project_path, test_item_id, target)

    def blocking_jobs(
        self, project_path: str, test_item_id: str, target: WorkTarget
    ) -> list[UploadJob]:
        """Unfinished jobs fixed to exactly this destination.

        The caller reads this inside `completion_guard` when the answer must
        stay true until the completion save lands.
        """
        with self._lock:
            jobs = [
                job
                for job in self._jobs.values()
                if job.project_path == project_path
                and job.test_item_id == test_item_id
                and job.target == target
                and job.status in BLOCKING_STATUSES
            ]
        live: list[UploadJob] = []
        for job in jobs:
            try:
                self._require_live(job)
            except UploadJobExpiredError:
                continue
            if job.status in BLOCKING_STATUSES:
                live.append(job)
        return sorted(live, key=lambda job: job.created_at)

    @contextlib.contextmanager
    def completion_guard(
        self, project_path: str, test_item_id: str, target: WorkTarget
    ) -> Generator[list[UploadJob]]:
        """Hold the gate from the blocking check until the caller saves."""
        with self._gate:
            yield self.blocking_jobs(project_path, test_item_id, target)

    def set_receiving_paused(
        self, project_path: str, test_item_id: str, target: WorkTarget, paused: bool
    ) -> bool:
        key = self._destination_key(project_path, test_item_id, target)
        with self._gate:
            if paused:
                self._paused_destinations.add(key)
            else:
                self._paused_destinations.discard(key)
        return paused

    def paused_destinations(self, project_path: str) -> list[tuple[str, WorkTarget]]:
        with self._gate:
            return sorted(
                (test_item_id, target)
                for path, test_item_id, target in self._paused_destinations
                if path == project_path
            )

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
            if job.status in LISTED_STATUSES:
                live.append(job)
        return sorted(live, key=lambda job: job.created_at)

    def _require_live(self, job: UploadJob) -> None:
        if job.status == EXPIRED:
            raise UploadJobExpiredError
        if datetime.now() >= job.expires_at and job.status in EXPIRABLE_STATUSES:
            with job.lock:
                job.status = EXPIRED
            self._remove_staged(job)
            raise UploadJobExpiredError

    def write_chunk(self, job: UploadJob, offset: int, data: bytes) -> UploadJob:
        with job.lock:
            self._require_live(job)
            if job.status not in WRITABLE_STATUSES:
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
                self._recover_after_write_failure(job)
                raise MaterialWriteError from error
            if len(job.head) < 64:
                job.head += data[: 64 - len(job.head)]
            job.confirmed_offset += len(data)
            self._touch(job)
            job.status = READY if job.confirmed_offset == job.size_bytes else UPLOADING
            return job

    def _recover_after_write_failure(self, job: UploadJob) -> None:
        """Drop the unconfirmed tail, fail the job, pause its source's queue.

        A failed write may have left bytes past the last confirmed offset.
        Rewinding keeps the confirmed prefix valid so the client can resume
        without re-sending anything the server already accepted.
        """
        with contextlib.suppress(OSError), job.staged_path.open("r+b") as handle:
            handle.truncate(job.confirmed_offset)
            handle.flush()
            os.fsync(handle.fileno())
        self.mark_failed(job)
        self._pause_pending_of_source(job)

    def _pause_pending_of_source(self, failed: UploadJob) -> None:
        """Pause only the not-yet-started work of the same upload source."""
        with self._lock:
            siblings = [
                job
                for job in self._jobs.values()
                if job.upload_id != failed.upload_id
                and job.project_path == failed.project_path
                and job.source == failed.source
                and job.status == PENDING
            ]
        for job in siblings:
            with job.lock:
                if job.status == PENDING:
                    job.status = PAUSED
                    self._touch(job)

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
            if job.status not in RESELECTABLE_STATUSES | {READY}:
                raise UploadJobStateError
            if job.size_bytes != size_bytes or job.fingerprint != fingerprint:
                raise UploadFileMismatchError
            self._touch(job)
            return job

    def mark_verifying(self, job: UploadJob) -> None:
        with job.lock:
            self._require_live(job)
            if job.confirmed_offset != job.size_bytes:
                raise UploadNotReadyError(job.confirmed_offset, job.size_bytes)
            if job.status == COMPLETED:
                raise UploadJobStateError
            job.status = VERIFYING
            self._touch(job)

    def mark_completed(
        self,
        job: UploadJob,
        material_id: str | None = None,
        material_kind: str | None = None,
    ) -> None:
        with job.lock:
            job.status = COMPLETED
            job.material_id = material_id
            job.material_kind = material_kind
            self._touch(job)
        self._remove_staged(job)

    def restore_ready(self, job: UploadJob) -> None:
        with job.lock:
            if job.status == VERIFYING:
                job.status = READY
                self._touch(job)

    def mark_failed(self, job: UploadJob) -> None:
        with job.lock:
            job.status = FAILED
            self._touch(job)

    def pause(self, job: UploadJob) -> UploadJob:
        """Stop accepting new progress without discarding confirmed chunks."""
        with job.lock:
            self._require_live(job)
            if job.status not in (PENDING, UPLOADING):
                raise UploadJobStateError
            job.status = PAUSED
            self._touch(job)
            return job

    def resume(self, job: UploadJob) -> UploadJob:
        """Return a paused or failed job to the state its progress implies."""
        with job.lock:
            self._require_live(job)
            if job.status not in (PAUSED, FAILED):
                raise UploadJobStateError
            if job.confirmed_offset == job.size_bytes:
                job.status = READY
            elif job.confirmed_offset == 0:
                job.status = PENDING
            else:
                job.status = UPLOADING
            self._touch(job)
            return job

    def cancel(self, job: UploadJob, reason: str | None = None) -> None:
        with job.lock:
            if job.status == COMPLETED:
                raise UploadJobStateError
            job.status = CANCELLED
            job.cancel_reason = reason
            self._touch(job)
        self._remove_staged(job)

    def clear_finished(self, project_path: str) -> int:
        """Forget completed, cancelled and failed records of one project.

        Unfinished work is never touched: the inspector only clears the
        history rows that no longer need to appear in the upload centre.
        """
        with self._lock:
            finished = [
                self._jobs.pop(upload_id)
                for upload_id, job in list(self._jobs.items())
                if job.project_path == project_path and job.status in CLEARABLE_STATUSES
            ]
        for job in finished:
            self._remove_staged(job)
        return len(finished)

    def cancel_project(self, project_path: str) -> None:
        """Forget every job and pause flag of a project that is no longer open."""
        with self._gate:
            self._paused_destinations = {
                key for key in self._paused_destinations if key[0] != project_path
            }
            with self._lock:
                jobs = [
                    self._jobs.pop(upload_id)
                    for upload_id, job in list(self._jobs.items())
                    if job.project_path == project_path
                ]
        for job in jobs:
            self._discard(job)

    def discard_orphaned_staging(self, project_path: str) -> int:
        """Remove staging no live job of this project can still use.

        A new process starts with an empty registry, so every ``.part`` left by
        a previous run is an orphan. When a job is still alive in this process,
        its confirmed chunks must survive reopening the same project.
        """
        with self._lock:
            live = any(
                job.project_path == project_path and job.status in EXPIRABLE_STATUSES
                for job in self._jobs.values()
            )
        if live:
            return 0
        return MaterialStorage(Path(project_path)).clear_upload_job_files()

    def _discard(self, job: UploadJob) -> None:
        with job.lock:
            if job.status not in (COMPLETED, CANCELLED):
                job.status = CANCELLED
        self._remove_staged(job)

    @staticmethod
    def _touch(job: UploadJob) -> None:
        """Count confirmed activity as use, so retention follows idle time."""
        now = datetime.now()
        job.updated_at = now
        job.expires_at = now + JOB_TTL

    @staticmethod
    def _remove_staged(job: UploadJob) -> None:
        with contextlib.suppress(OSError):
            job.staged_path.unlink(missing_ok=True)
