"""Editing boundary for the tool list of one open project.

Project tool edits validate against the bound standard of that project and
rewrite project.json under the shared per-project lock; they never touch
the global tool catalog. This module imports the projects package, so it
stays separate from the global tools service that projects.service itself
depends on.
"""

from __future__ import annotations

import uuid
from pathlib import Path

from uavshield.inspection_tools.models import (
    ProjectTool,
    ProjectToolAddRequest,
    WorkToolReference,
)
from uavshield.inspection_tools.repository import (
    MAX_TOOL_NAME_LENGTH,
    MAX_TOOL_VERSION_LENGTH,
    ToolCorruptError,
    ToolNotFoundError,
    ToolWriteError,
)
from uavshield.inspection_tools.service import InspectionToolsService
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


class ProjectToolInvalidError(Exception):
    """Raised when a submitted project tool field fails domain validation."""

    def __init__(self, issues: list[ProjectIssue]) -> None:
        super().__init__("project tool payload is invalid")
        self.issues = issues


class ProjectToolVersionConflictError(Exception):
    """Raised when the same project tool already stores a different version."""

    def __init__(self, existing: ProjectTool) -> None:
        super().__init__("project tool already exists with another version")
        self.existing = existing


class ProjectToolExistsError(Exception):
    """Raised when the addressed tool already joined the test item."""

    def __init__(self, existing: ProjectTool) -> None:
        super().__init__("project tool already joined the test item")
        self.existing = existing


class ProjectToolNameConflictError(Exception):
    """Raised when another project tool already uses the same name."""

    def __init__(self, other: ProjectTool) -> None:
        super().__init__("another project tool already uses this name")
        self.other = other


class ProjectToolCompletedWorksError(Exception):
    """Raised while completed works still reference the edited tool."""

    def __init__(self, references: list[WorkToolReference]) -> None:
        super().__init__("completed works still reference the project tool")
        self.references = references


class ProjectToolUsedError(Exception):
    """Raised while any work still selects the tool targeted for deletion."""

    def __init__(self, references: list[WorkToolReference]) -> None:
        super().__init__("works still select the project tool")
        self.references = references


class ProjectToolsService:
    """Editing boundary for the tool list of one open project.

    Every mutation validates against the bound standard of that project and
    rewrites project.json under the shared per-project lock. Project edits
    only ever touch the addressed project; the global catalog is read-only
    here.
    """

    def __init__(self, tools: InspectionToolsService, standards: StandardsRepository) -> None:
        self._tools = tools
        self._standards = standards

    def list_tools(self, raw_path: str) -> list[ProjectTool]:
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document = load_project_document(resolved)
            return sorted(document.tools, key=lambda tool: (tool.name.casefold(), tool.tool_id))

    def add_tool(self, request: ProjectToolAddRequest) -> tuple[ProjectTool, bool]:
        """Join one project tool to exactly one current test item.

        Returns the stored tool and whether a new project tool record was
        created. An existing tool with the same identity and the same
        version gains the test item instead of being duplicated; a different
        version is rejected so the project keeps one version per tool.
        """
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document = load_project_document(resolved)
            standard = self._require_bound_standard(document)
            self._require_test_item(document, standard, request.test_item_id)
            name, version, source = self._resolve_identity(request)

            existing = self._find_identity(document.tools, source, name)
            if existing is not None:
                if existing.version != version:
                    raise ProjectToolVersionConflictError(existing)
                if request.test_item_id in existing.test_item_ids:
                    raise ProjectToolExistsError(existing)
                updated = existing.model_copy(
                    update={"test_item_ids": [*existing.test_item_ids, request.test_item_id]}
                )
                self._persist(resolved, self._replace_tool(document, updated))
                return updated, False

            tool = ProjectTool(
                tool_id=uuid.uuid4().hex,
                source_tool_id=source,
                name=name,
                version=version,
                test_item_ids=[request.test_item_id],
            )
            self._persist(resolved, document.model_copy(update={"tools": [*document.tools, tool]}))
            return tool, True

    def update_tool(self, raw_path: str, tool_id: str, *, name: str, version: str) -> ProjectTool:
        """Rename or re-version one project tool for every reference at once.

        Works reference the tool id, so all of them display the new content
        immediately; while any referencing work is completed the change is
        blocked until those works are reopened.
        """
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document = load_project_document(resolved)
            standard = self._require_bound_standard(document)
            existing = self._require_tool(document, tool_id)
            normalized_name = self._validate_name(name)
            normalized_version = self._validate_version(version)

            for tool in document.tools:
                if tool.tool_id != tool_id and tool.name.casefold() == normalized_name.casefold():
                    raise ProjectToolNameConflictError(tool)

            completed = [
                reference
                for reference in self._work_references(document, standard, tool_id)
                if reference.status == "completed"
            ]
            if completed:
                raise ProjectToolCompletedWorksError(completed)

            updated = existing.model_copy(
                update={"name": normalized_name, "version": normalized_version}
            )
            self._persist(resolved, self._replace_tool(document, updated))
            return updated

    def delete_tool(self, raw_path: str, tool_id: str) -> None:
        """Remove an unused project tool; referenced tools stay untouched."""
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document = load_project_document(resolved)
            standard = self._require_bound_standard(document)
            self._require_tool(document, tool_id)

            references = self._work_references(document, standard, tool_id)
            if references:
                raise ProjectToolUsedError(references)

            self._persist(
                resolved,
                document.model_copy(
                    update={"tools": [tool for tool in document.tools if tool.tool_id != tool_id]}
                ),
            )

    def _resolve(self, raw_path: str) -> Path:
        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        return resolved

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

    @staticmethod
    def _require_test_item(
        document: ProjectDocument, standard: StandardDocument, test_item_id: str
    ) -> TestItem:
        scope = set(document.chapter_ids)
        for chapter in standard.chapters:
            if chapter.chapter_id not in scope:
                continue
            for item in chapter.test_items:
                if item.test_item_id == test_item_id:
                    return item
        raise ProjectToolInvalidError(
            [ProjectIssue("test_item_id", "errors.inspectionTools.testItemNotFound")]
        )

    @staticmethod
    def _require_tool(document: ProjectDocument, tool_id: str) -> ProjectTool:
        for tool in document.tools:
            if tool.tool_id == tool_id:
                return tool
        raise ToolNotFoundError

    @staticmethod
    def _work_references(
        document: ProjectDocument, standard: StandardDocument, tool_id: str
    ) -> list[WorkToolReference]:
        """Every inspection target work that currently selects the tool."""
        names = {
            item.test_item_id: item.name
            for chapter in standard.chapters
            for item in chapter.test_items
        }
        references: list[WorkToolReference] = []
        for test_item_id, entry in document.inspection_work.test_items.items():
            for target, work in entry.works.items():
                if tool_id in work.tool_ids:
                    references.append(
                        WorkToolReference(
                            test_item_id=test_item_id,
                            test_item_name=names.get(test_item_id, test_item_id),
                            target=str(target),
                            status=str(work.status),
                        )
                    )
        return references

    def _resolve_identity(self, request: ProjectToolAddRequest) -> tuple[str, str, str | None]:
        """Resolve name, version, and source id, preferring global truth."""
        if request.source_tool_id:
            global_tool = self._tools.get_tool(request.source_tool_id)
            if not global_tool.active:
                raise ProjectToolInvalidError(
                    [ProjectIssue("source_tool_id", "errors.inspectionTools.projectInactive")]
                )
            if not global_tool.versions:
                raise ToolCorruptError
            return global_tool.name, global_tool.versions[-1], global_tool.tool_id
        return (
            self._validate_name(request.name),
            self._validate_version(request.version),
            None,
        )

    @staticmethod
    def _find_identity(
        tools: list[ProjectTool], source: str | None, name: str
    ) -> ProjectTool | None:
        """Locate the one existing record of the same tool.

        A matching source id always identifies the same tool. Without a
        source id on either side, the trimmed case-insensitive full name
        decides, so a project never grows two versions of one tool.
        """
        normalized = name.casefold()
        for tool in tools:
            if source is not None and tool.source_tool_id == source:
                return tool
            if (tool.source_tool_id is None or source is None) and (
                tool.name.casefold() == normalized
            ):
                return tool
        return None

    @staticmethod
    def _validate_name(name: str | None) -> str:
        normalized = normalize_single_line(name or "")
        if not normalized:
            raise ProjectToolInvalidError(
                [ProjectIssue("name", "errors.inspectionTools.nameRequired")]
            )
        if len(normalized) > MAX_TOOL_NAME_LENGTH:
            raise ProjectToolInvalidError(
                [ProjectIssue("name", "errors.inspectionTools.nameTooLong")]
            )
        return normalized

    @staticmethod
    def _validate_version(version: str | None) -> str:
        normalized = normalize_single_line(version or "")
        if not normalized:
            raise ProjectToolInvalidError(
                [ProjectIssue("version", "errors.inspectionTools.versionRequired")]
            )
        if len(normalized) > MAX_TOOL_VERSION_LENGTH:
            raise ProjectToolInvalidError(
                [ProjectIssue("version", "errors.inspectionTools.versionTooLong")]
            )
        return normalized

    @staticmethod
    def _replace_tool(document: ProjectDocument, updated: ProjectTool) -> ProjectDocument:
        tools = [updated if tool.tool_id == updated.tool_id else tool for tool in document.tools]
        return document.model_copy(update={"tools": tools})

    @staticmethod
    def _persist(resolved: Path, document: ProjectDocument) -> None:
        try:
            write_json(resolved / "project.json", document.model_dump(mode="json"))
        except (OSError, ValueError) as error:
            raise ToolWriteError from error
