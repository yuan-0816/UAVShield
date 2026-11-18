"""Deep domain module for inspection work: the validation and persistence boundary.

Route handlers only translate HTTP input/output; every rule about which
inspection target works may exist, how they are addressed, and when project.json
may be rewritten lives here.
"""

from __future__ import annotations

import uuid
from pathlib import Path

from uavshield.inspection_work.models import (
    MAX_NOTE_LENGTH,
    InspectionChapterNav,
    InspectionMode,
    InspectionModeSwitchRequest,
    InspectionTestItemNav,
    InspectionTestItemWork,
    InspectionWorkData,
    InspectionWorkDocument,
    InspectionWorkResponse,
    InspectionWorkSaveRequest,
    InspectionWorkspaceResponse,
    InspectionWorkSummary,
    WorkStatus,
    WorkTarget,
    WorkToolState,
)
from uavshield.project_locks import project_lock
from uavshield.projects.models import ProjectDocument
from uavshield.projects.service import (
    ProjectPathInvalidError,
    ProjectStandardCorruptError,
    ProjectStandardMissingError,
    load_project_document,
    resolve_project_path,
)
from uavshield.projects.validation import ProjectIssue, normalize_single_line
from uavshield.standards.models import StandardDocument, TestItem
from uavshield.standards.repository import (
    StandardCorruptError,
    StandardNotFoundError,
    StandardsRepository,
)
from uavshield.storage import write_json


class InspectionWorkNotFoundError(Exception):
    """The addressed test item or inspection target work does not exist."""


class InspectionWorkRevisionConflictError(Exception):
    def __init__(self, expected: int, actual: int) -> None:
        super().__init__("inspection work revision is outdated")
        self.expected = expected
        self.actual = actual


class InspectionWorkInvalidError(Exception):
    def __init__(self, issues: list[ProjectIssue]) -> None:
        super().__init__("inspection work payload is invalid")
        self.issues = issues


class InspectionWorkInactiveError(Exception):
    """The addressed work exists but is not enabled under the current mode."""


class InspectionModeNotApplicableError(Exception):
    """Only test items that apply to both UAV and GCS can switch mode."""


class InspectionWorkWriteError(Exception):
    pass


def default_mode(item: TestItem) -> InspectionMode | None:
    """Dual-target test items start with split inspection; single-target items have no mode."""
    return "separate" if len(item.targets) > 1 else None


def next_status(
    status: WorkStatus, note: str, tools_state: WorkToolState = "unconfirmed"
) -> WorkStatus:
    """Saving actual content starts a work; deleting content never resets it.

    Confirming tool usage or N/A counts as content as well; staying
    unconfirmed with a blank note never starts a work.
    """
    if status == "not_started" and (note or tools_state != "unconfirmed"):
        return "in_progress"
    return status


def active_targets(item: TestItem, mode: InspectionMode | None) -> list[WorkTarget]:
    """Works that participate in the current inspection for this test item."""
    if len(item.targets) == 1:
        return [item.targets[0]]
    enabled: InspectionMode = mode or "separate"
    if enabled == "joint":
        return ["UAV_GCS"]
    return ["UAV", "GCS"]


def legal_work_targets(item: TestItem) -> list[WorkTarget]:
    """Every target a work may legally exist for, independent of the enabled mode."""
    if len(item.targets) == 1:
        return [item.targets[0]]
    return ["UAV", "GCS", "UAV_GCS"]


class InspectionWorkService:
    def __init__(self, standards: StandardsRepository) -> None:
        self._standards = standards

    def workspace(self, raw_path: str) -> InspectionWorkspaceResponse:
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            return self._workspace_response(document, standard)

    def read_work(
        self, raw_path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionWorkResponse:
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            chapter_id, work = self._locate(document, standard, test_item_id, target)
            return self._work_response(document, chapter_id, test_item_id, work)

    def save_work(self, request: InspectionWorkSaveRequest) -> InspectionWorkResponse:
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            chapter_id, work = self._locate(
                document, standard, request.test_item_id, request.target
            )

            note = normalize_single_line(request.note)
            if len(note) > MAX_NOTE_LENGTH:
                raise InspectionWorkInvalidError(
                    [ProjectIssue("note", "errors.inspectionWork.noteTooLong")]
                )
            tool_ids = list(dict.fromkeys(request.tool_ids))
            self._validate_tools(document, request.test_item_id, request.tools_state, tool_ids)
            if request.expected_revision != work.revision:
                raise InspectionWorkRevisionConflictError(request.expected_revision, work.revision)

            updated = work.model_copy(
                update={
                    "note": note,
                    "revision": work.revision + 1,
                    "status": next_status(work.status, note, request.tools_state),
                    "tools_state": request.tools_state,
                    "tool_ids": tool_ids,
                }
            )
            document = self._replace_work(document, request.test_item_id, request.target, updated)
            self._persist(resolved, document)
            return self._work_response(document, chapter_id, request.test_item_id, updated)

    def switch_mode(self, request: InspectionModeSwitchRequest) -> InspectionTestItemNav:
        """Switch the enabled mode of one test item as a dedicated command.

        Only the mode field changes; existing works of the now-disabled mode are
        kept untouched, and the first switch to a mode creates blank works without
        copying or merging anything from the other mode.
        """
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            _, item = self._require_item(document, standard, request.test_item_id)
            if len(item.targets) < 2:
                raise InspectionModeNotApplicableError

            entries = dict(document.inspection_work.test_items)
            entry = entries[request.test_item_id]
            mode_changed = entry.mode != request.mode
            if mode_changed:
                entries[request.test_item_id] = entry.model_copy(update={"mode": request.mode})
                document = document.model_copy(
                    update={"inspection_work": InspectionWorkDocument(test_items=entries)}
                )
            document, created = self._ensure_works(document, standard)
            if prepared or mode_changed or created:
                self._persist(resolved, document)
            return self._item_nav(item, document.inspection_work.test_items[request.test_item_id])

    def _resolve(self, raw_path: str) -> Path:
        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        return resolved

    @staticmethod
    def _validate_tools(
        document: ProjectDocument,
        test_item_id: str,
        tools_state: WorkToolState,
        tool_ids: list[str],
    ) -> None:
        """Enforce the three mutually exclusive tool states of one work.

        Unconfirmed keeps the selection empty, using needs at least one
        project tool that joined this test item, and N/A forbids any tool.
        """
        if tools_state == "using" and not tool_ids:
            raise InspectionWorkInvalidError(
                [ProjectIssue("tools_state", "errors.inspectionWork.toolsRequired")]
            )
        if tools_state == "na" and tool_ids:
            raise InspectionWorkInvalidError(
                [ProjectIssue("tool_ids", "errors.inspectionWork.toolsNotApplicable")]
            )
        if tools_state == "unconfirmed" and tool_ids:
            raise InspectionWorkInvalidError(
                [ProjectIssue("tools_state", "errors.inspectionWork.toolsUnconfirmed")]
            )
        known = {tool.tool_id: tool for tool in document.tools}
        for tool_id in tool_ids:
            tool = known.get(tool_id)
            if tool is None:
                raise InspectionWorkInvalidError(
                    [ProjectIssue("tool_ids", "errors.inspectionWork.toolUnknown")]
                )
            if test_item_id not in tool.test_item_ids:
                raise InspectionWorkInvalidError(
                    [ProjectIssue("tool_ids", "errors.inspectionWork.toolNotAvailable")]
                )

    def _load(self, resolved: Path) -> tuple[ProjectDocument, StandardDocument]:
        document = load_project_document(resolved)
        return document, self._require_bound_standard(document)

    def _require_bound_standard(self, document: ProjectDocument) -> StandardDocument:
        try:
            standard = self._standards.get(document.standard_version_id)
        except StandardNotFoundError as error:
            raise ProjectStandardMissingError from error
        except StandardCorruptError as error:
            raise ProjectStandardCorruptError from error
        if (
            standard.standard_id != document.standard_id
            or standard.version != document.standard_version
        ):
            raise ProjectStandardMissingError
        return standard

    def _ensure_works(
        self, document: ProjectDocument, standard: StandardDocument
    ) -> tuple[ProjectDocument, bool]:
        """Prepare legal works for every in-scope test item; never deletes existing data."""
        scope = set(document.chapter_ids)
        entries = dict(document.inspection_work.test_items)
        changed = False
        for chapter in standard.chapters:
            if chapter.chapter_id not in scope:
                continue
            for item in chapter.test_items:
                entry = entries.get(item.test_item_id)
                if entry is None:
                    entry = InspectionTestItemWork(mode=default_mode(item), works={})
                    entries[item.test_item_id] = entry
                    changed = True
                for target in active_targets(item, entry.mode):
                    if target in entry.works:
                        continue
                    entry.works[target] = InspectionWorkData(
                        work_id=uuid.uuid4().hex,
                        target=target,
                    )
                    changed = True
        if not changed:
            return document, False
        updated = document.model_copy(
            update={"inspection_work": InspectionWorkDocument(test_items=entries)}
        )
        return updated, True

    def _locate(
        self,
        document: ProjectDocument,
        standard: StandardDocument,
        test_item_id: str,
        target: WorkTarget,
    ) -> tuple[str, InspectionWorkData]:
        chapter_id, item = self._require_item(document, standard, test_item_id)
        if target not in legal_work_targets(item):
            raise InspectionWorkNotFoundError
        entry = document.inspection_work.test_items.get(test_item_id)
        mode = entry.mode if entry is not None else None
        if target not in active_targets(item, mode):
            raise InspectionWorkInactiveError
        work = entry.works.get(target) if entry is not None else None
        if work is None:
            raise InspectionWorkNotFoundError
        return chapter_id, work

    def _require_item(
        self,
        document: ProjectDocument,
        standard: StandardDocument,
        test_item_id: str,
    ) -> tuple[str, TestItem]:
        scope = set(document.chapter_ids)
        for chapter in standard.chapters:
            if chapter.chapter_id not in scope:
                continue
            for item in chapter.test_items:
                if item.test_item_id == test_item_id:
                    return chapter.chapter_id, item
        raise InspectionWorkNotFoundError

    def _replace_work(
        self,
        document: ProjectDocument,
        test_item_id: str,
        target: WorkTarget,
        work: InspectionWorkData,
    ) -> ProjectDocument:
        entries = dict(document.inspection_work.test_items)
        entry = entries.get(test_item_id)
        if entry is None:
            raise InspectionWorkNotFoundError
        works = dict(entry.works)
        works[target] = work
        entries[test_item_id] = entry.model_copy(update={"works": works})
        return document.model_copy(
            update={"inspection_work": InspectionWorkDocument(test_items=entries)}
        )

    def _workspace_response(
        self, document: ProjectDocument, standard: StandardDocument
    ) -> InspectionWorkspaceResponse:
        scope = set(document.chapter_ids)
        chapters: list[InspectionChapterNav] = []
        for chapter in standard.chapters:
            if chapter.chapter_id not in scope:
                continue
            items: list[InspectionTestItemNav] = []
            for item in chapter.test_items:
                entry = document.inspection_work.test_items.get(item.test_item_id)
                items.append(self._item_nav(item, entry))
            chapters.append(
                InspectionChapterNav(
                    chapter_id=chapter.chapter_id,
                    name=chapter.name,
                    test_items=items,
                )
            )
        return InspectionWorkspaceResponse(
            project_id=document.project_id,
            standard_version_id=document.standard_version_id,
            chapter_ids=list(document.chapter_ids),
            chapters=chapters,
        )

    def _work_response(
        self,
        document: ProjectDocument,
        chapter_id: str,
        test_item_id: str,
        work: InspectionWorkData,
    ) -> InspectionWorkResponse:
        return InspectionWorkResponse(
            project_id=document.project_id,
            chapter_id=chapter_id,
            test_item_id=test_item_id,
            target=work.target,
            work_id=work.work_id,
            status=work.status,
            revision=work.revision,
            note=work.note,
            tools_state=work.tools_state,
            tool_ids=list(work.tool_ids),
        )

    @staticmethod
    def _item_nav(item: TestItem, entry: InspectionTestItemWork | None) -> InspectionTestItemNav:
        works: list[InspectionWorkSummary] = []
        mode = entry.mode if entry is not None else None
        if entry is not None:
            enabled = set(active_targets(item, mode))
            for target, work in entry.works.items():
                works.append(
                    InspectionWorkSummary(
                        target=target,
                        work_id=work.work_id,
                        status=work.status,
                        revision=work.revision,
                        is_active=target in enabled,
                    )
                )
        return InspectionTestItemNav(
            test_item_id=item.test_item_id,
            name=item.name,
            targets=list(item.targets),
            mode=mode,
            works=works,
        )

    @staticmethod
    def _persist(resolved: Path, document: ProjectDocument) -> None:
        try:
            write_json(resolved / "project.json", document.model_dump(mode="json"))
        except (OSError, ValueError) as error:
            raise InspectionWorkWriteError from error
