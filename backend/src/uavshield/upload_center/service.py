"""Project-level projection of the one upload job registry.

Local and external uploads already share a single `UploadJobRegistry`. The
centre does not own a queue: it lists that registry by project path, names
each destination and device, and performs only the transitions that are safe
to command from the computer side.
"""

from __future__ import annotations

from collections.abc import Callable

from uavshield.inspection_work.models import WorkTarget
from uavshield.inspection_work.service import InspectionWorkService
from uavshield.projects.service import ProjectPathInvalidError, resolve_project_path
from uavshield.upload_center.models import (
    ProjectUploadDestination,
    ProjectUploadJobResponse,
    ProjectUploadJobsResponse,
    ProjectUploadReceivingResponse,
)
from uavshield.upload_ingress.jobs import UploadJob, UploadJobRegistry

Destinations = dict[str, tuple[str, set[WorkTarget]]]


class ProjectUploadCenterService:
    def __init__(self, inspection: InspectionWorkService, jobs: UploadJobRegistry) -> None:
        self._inspection = inspection
        self._jobs = jobs

    def list_jobs(self, raw_path: str) -> ProjectUploadJobsResponse:
        project_path = self._project_path(raw_path)
        destinations = self._destinations(project_path)
        return ProjectUploadJobsResponse(
            jobs=[
                self._row(job, project_path, destinations)
                for job in self._jobs.list_for_project(project_path)
            ],
            paused_destinations=[
                ProjectUploadDestination(test_item_id=test_item_id, target=target)
                for test_item_id, target in self._jobs.paused_destinations(project_path)
            ],
        )

    def set_receiving(
        self,
        raw_path: str,
        test_item_id: str,
        target: WorkTarget,
        paused: bool,
    ) -> ProjectUploadReceivingResponse:
        """Pause or resume new external jobs fixed to one active work."""
        project_path = self._project_path(raw_path)
        if paused:
            # A paused destination must still be a work the inspector can
            # open; resuming stays possible after a mode switch disabled it.
            self._inspection.require_active_work(project_path, test_item_id, target)
        self._jobs.set_receiving_paused(project_path, test_item_id, target, paused)
        return ProjectUploadReceivingResponse(
            test_item_id=test_item_id,
            target=target,
            paused=paused,
        )

    def pause(self, raw_path: str, upload_id: str) -> ProjectUploadJobResponse:
        return self._command(raw_path, upload_id, self._jobs.pause)

    def resume(self, raw_path: str, upload_id: str) -> ProjectUploadJobResponse:
        return self._command(raw_path, upload_id, self._jobs.resume)

    def cancel(
        self, raw_path: str, upload_id: str, reason: str | None = None
    ) -> ProjectUploadJobResponse:
        project_path = self._project_path(raw_path)
        job = self._jobs.get(project_path, upload_id)
        self._jobs.cancel(job, reason)
        return self._row(job, project_path, self._destinations(project_path))

    def clear_finished(self, raw_path: str) -> int:
        return self._jobs.clear_finished(self._project_path(raw_path))

    def _command(
        self, raw_path: str, upload_id: str, action: Callable[[UploadJob], UploadJob]
    ) -> ProjectUploadJobResponse:
        project_path = self._project_path(raw_path)
        job = self._jobs.get(project_path, upload_id)
        return self._row(action(job), project_path, self._destinations(project_path))

    def _destinations(self, project_path: str) -> Destinations:
        """Display name and currently enabled targets of every test item."""
        workspace = self._inspection.workspace(project_path)
        destinations: Destinations = {}
        for chapter in workspace.chapters:
            for item in chapter.test_items:
                destinations[item.test_item_id] = (
                    item.name,
                    {summary.target for summary in item.works if summary.is_active},
                )
        return destinations

    def _row(
        self,
        job: UploadJob,
        project_path: str,
        destinations: Destinations,
    ) -> ProjectUploadJobResponse:
        name, active_targets = destinations.get(job.test_item_id, (job.test_item_id, set()))
        return ProjectUploadJobResponse(
            upload_id=job.upload_id,
            test_item_id=job.test_item_id,
            test_item_name=name,
            target=job.target,
            target_active=job.target in active_targets,
            original_filename=job.original_filename,
            size_bytes=job.size_bytes,
            chunk_size=job.chunk_size,
            confirmed_offset=job.confirmed_offset,
            status=job.status,
            source=job.source,
            cancel_reason=job.cancel_reason,
            material_id=job.material_id,
            derived_status=self._derived_status(project_path, job),
            created_at=job.created_at,
            expires_at=job.expires_at,
        )

    def _derived_status(self, project_path: str, job: UploadJob) -> str | None:
        if job.material_id is None or job.material_kind != "photo":
            return None
        return self._inspection.material_derived_status(
            project_path, job.test_item_id, job.target, job.material_id
        )

    @staticmethod
    def _project_path(raw_path: str) -> str:
        """The canonical project path every job of this API is keyed by."""
        resolved, issues = resolve_project_path(raw_path)
        if resolved is None or issues:
            raise ProjectPathInvalidError(issues)
        return str(resolved)
