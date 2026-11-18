"""Filesystem-backed catalog of global inspection tools."""

import uuid
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from uavshield.inspection_tools.models import InspectionTool
from uavshield.standards.validation import normalize_single_line
from uavshield.storage import read_json, write_json

MAX_TOOL_NAME_LENGTH = 120
MAX_TOOL_VERSION_LENGTH = 60


class ToolNotFoundError(Exception):
    """Raised when a source tool id is not in the global catalog."""


class ToolCorruptError(Exception):
    """Raised when the tools catalog file cannot be read as valid tools."""


class ToolWriteError(Exception):
    """Raised when the tools catalog cannot be written to disk."""


class ToolInvalidError(Exception):
    """Raised when a submitted tool field fails validation."""

    def __init__(self, field: str, message_key: str) -> None:
        super().__init__(message_key)
        self.field = field
        self.message_key = message_key


class ToolNameConflictError(Exception):
    """Raised when another tool already uses the same normalized name."""

    def __init__(self, tool_id: str) -> None:
        super().__init__("tool name already exists")
        self.tool_id = tool_id


class ToolVersionUnchangedError(Exception):
    """Raised when an update would append the current latest version again."""


class InspectionToolsRepository:
    def __init__(self, data_dir: Path) -> None:
        self._path = data_dir / "inspection-tools" / "tools.json"

    def list(self) -> list[InspectionTool]:
        tools = self._read()
        return sorted(tools, key=lambda tool: (tool.name.casefold(), tool.tool_id))

    def get(self, tool_id: str) -> InspectionTool:
        for tool in self._read():
            if tool.tool_id == tool_id:
                return tool
        raise ToolNotFoundError

    def create(self, name: str, version: str) -> InspectionTool:
        normalized_name = self._validate_name(name)
        normalized_version = self._validate_version(version)
        tools = self._read()
        self._ensure_name_free(tools, normalized_name, except_id=None)
        tool = InspectionTool(
            tool_id=uuid.uuid4().hex,
            name=normalized_name,
            active=True,
            versions=[normalized_version],
        )
        tools.append(tool)
        self._write(tools)
        return tool

    def update(self, tool_id: str, *, name: str, version: str | None = None) -> InspectionTool:
        normalized_name = self._validate_name(name)
        tools = self._read()
        tool = self._find(tools, tool_id)
        self._ensure_name_free(tools, normalized_name, except_id=tool_id)
        updated = tool
        if version is not None:
            normalized_version = self._validate_version(version)
            if updated.versions and normalized_version == updated.versions[-1]:
                raise ToolVersionUnchangedError
            updated = updated.model_copy(
                update={"versions": [*updated.versions, normalized_version]}
            )
        if updated.name != normalized_name:
            updated = updated.model_copy(update={"name": normalized_name})
        if updated is not tool:
            self._replace(tools, updated)
        self._write(tools)
        return updated

    def set_active(self, tool_id: str, active: bool) -> InspectionTool:
        tools = self._read()
        tool = self._find(tools, tool_id)
        updated = tool.model_copy(update={"active": active})
        self._replace(tools, updated)
        self._write(tools)
        return updated

    def delete(self, tool_id: str) -> None:
        tools = self._read()
        self._find(tools, tool_id)
        remaining = [tool for tool in tools if tool.tool_id != tool_id]
        self._write(remaining)

    @staticmethod
    def _find(tools: list[InspectionTool], tool_id: str) -> InspectionTool:
        for tool in tools:
            if tool.tool_id == tool_id:
                return tool
        raise ToolNotFoundError

    @staticmethod
    def _ensure_name_free(tools: list[InspectionTool], name: str, *, except_id: str | None) -> None:
        for tool in tools:
            if tool.tool_id == except_id:
                continue
            if tool.name.casefold() == name.casefold():
                raise ToolNameConflictError(tool.tool_id)

    @staticmethod
    def _validate_name(name: str) -> str:
        normalized = normalize_single_line(name)
        if not normalized:
            raise ToolInvalidError("name", "errors.inspectionTools.nameRequired")
        if len(normalized) > MAX_TOOL_NAME_LENGTH:
            raise ToolInvalidError("name", "errors.inspectionTools.nameTooLong")
        return normalized

    @staticmethod
    def _validate_version(version: str) -> str:
        normalized = normalize_single_line(version)
        if not normalized:
            raise ToolInvalidError("version", "errors.inspectionTools.versionRequired")
        if len(normalized) > MAX_TOOL_VERSION_LENGTH:
            raise ToolInvalidError("version", "errors.inspectionTools.versionTooLong")
        return normalized

    @staticmethod
    def _replace(tools: list[InspectionTool], updated: InspectionTool) -> None:
        for index, tool in enumerate(tools):
            if tool.tool_id == updated.tool_id:
                tools[index] = updated
                return

    def _read(self) -> list[InspectionTool]:
        if not self._path.exists():
            return []
        try:
            payload: Any = read_json(self._path)
            return [InspectionTool.model_validate(item) for item in payload["tools"]]
        except (
            OSError,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            ValidationError,
        ) as error:
            raise ToolCorruptError from error

    def _write(self, tools: list[InspectionTool]) -> None:
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            write_json(
                self._path,
                {"tools": [tool.model_dump(mode="json") for tool in tools]},
            )
        except (OSError, ValueError) as error:
            raise ToolWriteError from error
