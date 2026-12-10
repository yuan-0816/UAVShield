"""Domain logic of the project-scoped local upload jobs.

The job fixes its destination when the file is queued. Switching test items,
changing the target work, or unmounting the material panel never touches a
job: the registry keeps the confirmed chunks and the loopback API keeps
answering by project path.
"""

from __future__ import annotations

from uavshield.inspection_work.material_storage import MaterialWriteError
from uavshield.inspection_work.models import InspectionMaterialRecord, WorkTarget
from uavshield.inspection_work.service import InspectionWorkService, InspectionWorkWriteError
from uavshield.projects.service import require_project_path
from uavshield.upload_ingress.jobs import LOCAL_SOURCE, UploadJob, UploadJobRegistry
from uavshield.upload_ingress.models import UploadJobResponse, upload_job_response


class MaterialUploadService:
    def __init__(self, inspection: InspectionWorkService, jobs: UploadJobRegistry) -> None:
        self._inspection = inspection
        self._jobs = jobs

    def create(
        self,
        raw_path: str,
        test_item_id: str,
        target: WorkTarget,
        filename: str,
        content_type: str,
        size_bytes: int,
        fingerprint: str,
    ) -> UploadJobResponse:
        project_path = require_project_path(raw_path)
        try:
            self._inspection.require_active_work(project_path, test_item_id, target)
        except InspectionWorkWriteError as error:
            raise MaterialWriteError from error
        job = self._jobs.create(
            project_path,
            test_item_id,
            target,
            filename,
            content_type,
            size_bytes,
            fingerprint,
            source=LOCAL_SOURCE,
        )
        return upload_job_response(job)

    def list_jobs(self, raw_path: str) -> list[UploadJobResponse]:
        project_path = require_project_path(raw_path)
        return [upload_job_response(job) for job in self._jobs.list_for_project(project_path)]

    def get_job(self, raw_path: str, upload_id: str) -> UploadJobResponse:
        project_path = require_project_path(raw_path)
        return upload_job_response(self._jobs.get(project_path, upload_id))

    def write_chunk(
        self, raw_path: str, upload_id: str, offset: int, data: bytes
    ) -> UploadJobResponse:
        project_path = require_project_path(raw_path)
        job = self._jobs.get(project_path, upload_id)
        return upload_job_response(self._jobs.write_chunk(job, offset, data))

    def reselect_job(
        self, raw_path: str, upload_id: str, size_bytes: int, fingerprint: str
    ) -> UploadJobResponse:
        job = self._resolve_job(raw_path, upload_id)
        return upload_job_response(self._jobs.verify_reselected(job, size_bytes, fingerprint))

    def pause_job(self, raw_path: str, upload_id: str) -> UploadJobResponse:
        return upload_job_response(self._jobs.pause(self._resolve_job(raw_path, upload_id)))

    def resume_job(self, raw_path: str, upload_id: str) -> UploadJobResponse:
        return upload_job_response(self._jobs.resume(self._resolve_job(raw_path, upload_id)))

    def complete_job(self, raw_path: str, upload_id: str) -> InspectionMaterialRecord:
        project_path = require_project_path(raw_path)
        job = self._jobs.get(project_path, upload_id)
        self._jobs.mark_verifying(job)
        try:
            record = self._inspection.commit_staged_upload(
                project_path,
                job.test_item_id,
                job.target,
                job.original_filename,
                job.content_type,
                job.staged_path,
                job.size_bytes,
                job.head,
            )
        except Exception:
            self._jobs.restore_ready(job)
            raise
        self._jobs.mark_completed(job, record.material_id, record.kind)
        return record

    def cancel_job(self, raw_path: str, upload_id: str) -> UploadJobResponse:
        job = self._resolve_job(raw_path, upload_id)
        self._jobs.cancel(job)
        return upload_job_response(job)

    def _resolve_job(self, raw_path: str, upload_id: str) -> UploadJob:
        return self._jobs.get(require_project_path(raw_path), upload_id)
