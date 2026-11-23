"""Domain logic of the restricted upload ingress.

The token gate and the destination projection live here; HTTP concerns
stay in the router and file writes stay in the shared inspection work
material storage.
"""

from __future__ import annotations

from typing import BinaryIO

from uavshield.inspection_work.models import InspectionMaterialRecord, WorkTarget
from uavshield.inspection_work.service import InspectionWorkService
from uavshield.upload_ingress.events import MaterialUploadedEvent, UploadEventInbox
from uavshield.upload_ingress.models import UploadDestination, UploadDestinationsResponse
from uavshield.upload_ingress.sessions import UploadSession, UploadSessionRegistry


class InvalidUploadSessionError(Exception):
    """The presented token does not match the active upload session."""


class UploadIngressService:
    def __init__(
        self,
        sessions: UploadSessionRegistry,
        inspection: InspectionWorkService,
        events: UploadEventInbox,
    ) -> None:
        self._sessions = sessions
        self._inspection = inspection
        self._events = events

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
        return UploadDestinationsResponse(destinations=destinations)

    def upload(
        self,
        token: str | None,
        test_item_id: str,
        target: WorkTarget,
        filename: str,
        content_type: str,
        stream: BinaryIO,
    ) -> InspectionMaterialRecord:
        """Stream one file through the shared material storage of the project.

        The destination is validated by the inspection work domain module
        against the session's own project; no path ever arrives from the
        external device. A successful commit is announced to the main
        process inbox so the loopback API can notify the browser.
        """
        session = self.require_session(token)
        record = self._inspection.upload_material(
            session.project_path,
            test_item_id,
            target,
            filename,
            content_type,
            stream,
            commit_gate=lambda: self._require_active(session),
        )
        self._events.publish(
            MaterialUploadedEvent(
                project_path=session.project_path,
                project_id=session.project_id,
                test_item_id=test_item_id,
                test_item_name=self._test_item_name(session.project_path, test_item_id),
                target=target,
                material_id=record.material_id,
                kind=record.kind,
            )
        )
        return record

    def _test_item_name(self, project_path: str, test_item_id: str) -> str:
        """Display name of the destination, so the computer side can name it."""
        workspace = self._inspection.workspace(project_path)
        for chapter in workspace.chapters:
            for item in chapter.test_items:
                if item.test_item_id == test_item_id:
                    return item.name
        return test_item_id
