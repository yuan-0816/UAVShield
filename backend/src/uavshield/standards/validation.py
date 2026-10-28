"""Validation and ordering rules for inspection standard identity fields."""

import re
from dataclasses import dataclass

STANDARD_ID_PATTERN = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
VERSION_PATTERN = re.compile(r"(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))*")
CHAPTER_ID_PATTERN = re.compile(r"\d+(?:\.\d+)*")
TEST_ITEM_ID_PATTERN = re.compile(r"\d+(?:\.\d+)*")


@dataclass(frozen=True, slots=True)
class DraftFieldError(ValueError):
    field: str
    message_key: str

    def __str__(self) -> str:
        return f"{self.field}: {self.message_key}"


def normalize_single_line(value: str) -> str:
    return " ".join(value.split())


def normalize_identity(name: str, standard_id: str, version: str) -> tuple[str, str, str]:
    normalized_name = normalize_single_line(name)

    if standard_id and STANDARD_ID_PATTERN.fullmatch(standard_id) is None:
        raise DraftFieldError("standard_id", "errors.standards.standardIdInvalid")
    normalize_version(version)

    return normalized_name, standard_id, version


def normalize_version(version: str) -> str:
    if version and VERSION_PATTERN.fullmatch(version) is None:
        raise DraftFieldError("version", "errors.standards.versionInvalid")
    return version


def version_sort_key(version: str) -> tuple[int, ...]:
    if version == "":
        return ()
    return tuple(int(segment) for segment in version.split("."))
