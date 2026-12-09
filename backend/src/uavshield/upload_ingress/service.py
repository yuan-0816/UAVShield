"""Domain logic of the restricted upload ingress.

The token gate and the destination projection live here; HTTP concerns
stay in the router and file writes stay in the shared inspection work
material storage.
"""

from __future__ import annotations

import re

from uavshield.inspection_work.models import InspectionMaterialRecord, WorkTarget
from uavshield.inspection_work.service import (
    InspectionWorkCompletedError,
    InspectionWorkInactiveError,
    InspectionWorkNotFoundError,
    InspectionWorkService,
)
from uavshield.upload_ingress.jobs import LOCAL_SOURCE, UploadJob, UploadJobRegistry
from uavshield.upload_ingress.models import (
    UploadDestination,
    UploadDestinationsResponse,
    UploadJobResponse,
)
from uavshield.upload_ingress.sessions import UploadSession, UploadSessionRegistry


class InvalidUploadSessionError(Exception):
    """The presented token does not match the active upload session."""


# Device ids are chosen by the external page and only label a source in the
# upload centre; they are never accounts or identities, so a malformed value
# simply falls back to the upload session.
DEVICE_ID_PATTERN = re.compile(r"[A-Za-z0-9._-]{1,64}")


def upload_source(session: UploadSession, device_id: str | None) -> str:
    """Source label of one device inside the active upload session."""
    candidate = (device_id or "").strip()
    if candidate == LOCAL_SOURCE or DEVICE_ID_PATTERN.fullmatch(candidate) is None:
        return session.session_id
    return candidate


class UploadIngressService:
    def __init__(
        self,
        sessions: UploadSessionRegistry,
        inspection: InspectionWorkService,
        jobs: UploadJobRegistry,
    ) -> None:
        self._sessions = sessions
        self._inspection = inspection
        self._jobs = jobs

    def require_session(self, token: str | None) -> UploadSession:
        session = self._sessions.resolve(token)
        if session is None:
            raise InvalidUploadSessionError
        return session

    def _require_active(self, session: UploadSession) -> None:
        """Commit gate: refuse success once the session was revoked."""
        if not self._sessions.is_active(session):
            raise InvalidUploadSessionError

    def destinations(self, token: str | None) -> UploadDestinationsResponse:
        """Project the open project's uploadable test items and active targets.

        Only stable identifiers, display names, and currently active
        targets leave this method: no project path, project information,
        standard data, or existing material.
        """
        session = self.require_session(token)
        workspace = self._inspection.workspace(session.project_path)
        destinations: list[UploadDestination] = []
        for chapter in workspace.chapters:
            for item in chapter.test_items:
                targets: list[WorkTarget] = [
                    summary.target for summary in item.works if summary.is_active
                ]
                if targets:
                    destinations.append(
                        UploadDestination(
                            test_item_id=item.test_item_id,
                            name=item.name,
                            targets=targets,
                        )
                    )
        return UploadDestinationsResponse(
            project_name=session.project_name,
            destinations=destinations,
        )

    def create_job(
        self,
        token: str | None,
        test_item_id: str,
        target: WorkTarget,
        filename: str,
        content_type: str,
        size_bytes: int,
        fingerprint: str,
        device_id: str | None = None,
    ) -> UploadJobResponse:
        """Create one resumable job with its destination fixed for its lifetime."""
        session = self.require_session(token)
        self._require_active_destination(session, test_item_id, target)
        job = self._jobs.create(
            session.project_path,
            session.project_id,
            test_item_id,
            target,
            filename,
            content_type,
            size_bytes,
            fingerprint,
            source=upload_source(session, device_id),
        )
        return self._job_response(job)

    def list_jobs(self, token: str | None) -> list[UploadJobResponse]:
        session = self.require_session(token)
        return [
            self._job_response(job) for job in self._jobs.list_for_project(session.project_path)
        ]

    def get_job(self, token: str | None, upload_id: str) -> UploadJobResponse:
        session = self.require_session(token)
        return self._job_response(self._jobs.get(session.project_path, upload_id))

    def write_chunk(
        self, token: str | None, upload_id: str, offset: int, data: bytes
    ) -> UploadJobResponse:
        session = self.require_session(token)
        job = self._jobs.get(session.project_path, upload_id)
        return self._job_response(self._jobs.write_chunk(job, offset, data))

    def reselect_job(
        self, token: str | None, upload_id: str, size_bytes: int, fingerprint: str
    ) -> UploadJobResponse:
        """Verify a reselected local file against the job's fixed identity."""
        session = self.require_session(token)
        job = self._jobs.get(session.project_path, upload_id)
        return self._job_response(self._jobs.verify_reselected(job, size_bytes, fingerprint))

    def complete_job(self, token: str | None, upload_id: str) -> InspectionMaterialRecord:
        session = self.require_session(token)
        job = self._jobs.get(session.project_path, upload_id)
        self._jobs.mark_verifying(job)
        try:
            record = self._inspection.commit_staged_upload(
                session.project_path,
                job.test_item_id,
                job.target,
                job.original_filename,
                job.content_type,
                job.staged_path,
                job.size_bytes,
                job.head,
                commit_gate=lambda: self._require_active(session),
            )
        except Exception:
            self._jobs.restore_ready(job)
            raise
        self._jobs.mark_completed(job, record.material_id, record.kind)
        return record

    def cancel_job(
        self, token: str | None, upload_id: str, reason: str | None = None
    ) -> UploadJobResponse:
        session = self.require_session(token)
        job = self._jobs.get(session.project_path, upload_id)
        self._jobs.cancel(job, reason)
        return self._job_response(job)

    def _require_active_destination(
        self, session: UploadSession, test_item_id: str, target: WorkTarget
    ) -> None:
        workspace = self._inspection.workspace(session.project_path)
        for chapter in workspace.chapters:
            for item in chapter.test_items:
                if item.test_item_id != test_item_id:
                    continue
                active = {summary.target: summary for summary in item.works if summary.is_active}
                summary = active.get(target)
                if summary is None:
                    raise InspectionWorkInactiveError
                if summary.status == "completed":
                    raise InspectionWorkCompletedError
                return
        raise InspectionWorkNotFoundError

    @staticmethod
    def _job_response(job: UploadJob) -> UploadJobResponse:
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
