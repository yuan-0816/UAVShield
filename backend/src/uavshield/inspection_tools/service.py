"""Deep domain module for global inspection tools.

The route layer only translates HTTP input/output; every rule about tool
naming, version history, standard test item links, and project snapshots
lives here.
"""

from __future__ import annotations

import uuid

from uavshield.inspection_tools.models import (
    InspectionTool,
    ProjectTool,
    ToolReference,
)
from uavshield.inspection_tools.repository import InspectionToolsRepository
from uavshield.standards.models import StandardDocument, StandardDraftUpdate
from uavshield.standards.repository import StandardsRepository
from uavshield.standards.validation import DraftFieldError


class ToolInUseError(Exception):
    """Raised when a tool is still referenced by standard test items."""

    def __init__(self, references: list[ToolReference]) -> None:
        super().__init__("tool is still referenced by standard test items")
        self.references = references


class InspectionToolsService:
    def __init__(
        self, repository: InspectionToolsRepository, standards: StandardsRepository
    ) -> None:
        self._repository = repository
        self._standards = standards

    def list_tools(self) -> list[InspectionTool]:
        return self._repository.list()

    def get_tool(self, tool_id: str) -> InspectionTool:
        return self._repository.get(tool_id)

    def create_tool(self, name: str, version: str) -> InspectionTool:
        return self._repository.create(name, version)

    def update_tool(self, tool_id: str, *, name: str, version: str | None = None) -> InspectionTool:
        return self._repository.update(tool_id, name=name, version=version)

    def set_tool_active(self, tool_id: str, active: bool) -> InspectionTool:
        return self._repository.set_active(tool_id, active)

    def delete_tool(self, tool_id: str) -> None:
        references = self.references(tool_id)
        if references:
            raise ToolInUseError(references)
        self._repository.delete(tool_id)

    def references(self, tool_id: str) -> list[ToolReference]:
        references: list[ToolReference] = []
        for document in self._standards.list_documents():
            for chapter in document.chapters:
                for item in chapter.test_items:
                    if tool_id in item.tool_source_ids:
                        references.append(
                            ToolReference(
                                standard_version_id=document.standard_version_id,
                                standard_name=document.name,
                                chapter_id=chapter.chapter_id,
                                chapter_name=chapter.name,
                                test_item_id=item.test_item_id,
                                test_item_name=item.name,
                            )
                        )
        return references

    def validate_draft_links(self, update: StandardDraftUpdate, previous: StandardDocument) -> None:
        """Reject unknown tools and new links to deactivated tools.

        Links that already exist in the stored document are preserved even
        when their tool has been deactivated; only newly added links must
        point at an active tool. Removing links is always allowed.
        """
        previous_links = {
            item.test_item_id: set(item.tool_source_ids)
            for chapter in previous.chapters
            for item in chapter.test_items
        }
        known = {tool.tool_id: tool for tool in self._repository.list()}
        for chapter_index, chapter in enumerate(update.chapters):
            for item_index, item in enumerate(chapter.test_items):
                field = f"chapters.{chapter_index}.test_items.{item_index}.tool_source_ids"
                existing = previous_links.get(item.test_item_id, set())
                for source_id in item.tool_source_ids:
                    tool = known.get(source_id)
                    if tool is None:
                        raise DraftFieldError(field, "errors.inspectionTools.linkUnknown")
                    if not tool.active and source_id not in existing:
                        raise DraftFieldError(field, "errors.inspectionTools.linkInactive")

    def snapshot_for_scope(
        self,
        standard: StandardDocument,
        scope: list[str],
        existing: list[ProjectTool],
    ) -> list[ProjectTool]:
        """Return project tool snapshots for the given chapter scope.

        Tools already snapshotted keep their stored name, version, and
        project id, so re-adding a chapter never refreshes an existing
        snapshot. Only test items that are new to a stored tool get added to
        its availability list, and only tools absent from the snapshot are
        created from the current latest active global version.
        """
        snapshot = [tool.model_copy(deep=True) for tool in existing]
        by_source = {
            tool.source_tool_id: tool for tool in snapshot if tool.source_tool_id is not None
        }
        active_by_id = {
            tool.tool_id: tool for tool in self._repository.list() if tool.active and tool.versions
        }
        for chapter in standard.chapters:
            if chapter.chapter_id not in scope:
                continue
            for item in chapter.test_items:
                for source_id in item.tool_source_ids:
                    stored = by_source.get(source_id)
                    if stored is None:
                        global_tool = active_by_id.get(source_id)
                        if global_tool is None:
                            continue
                        stored = ProjectTool(
                            tool_id=uuid.uuid4().hex,
                            source_tool_id=source_id,
                            name=global_tool.name,
                            version=global_tool.versions[-1],
                            test_item_ids=[item.test_item_id],
                        )
                        by_source[source_id] = stored
                        snapshot.append(stored)
                    elif item.test_item_id not in stored.test_item_ids:
                        stored.test_item_ids = [
                            *stored.test_item_ids,
                            item.test_item_id,
                        ]
        return snapshot
