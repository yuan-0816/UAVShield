"""Validation and normalization for atomic project creation."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

TAIPEI = ZoneInfo("Asia/Taipei")
WINDOWS_RESERVED_CHARS = set('\\/:*?"<>|')
RESERVED_BASENAMES = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")


@dataclass(frozen=True, slots=True)
class ProjectIssue:
    field_path: str
    message_key: str
    params: dict[str, str] | None = None


def validate_project_name(name: str) -> ProjectIssue | None:
    """Agreed Windows-compatible display-name rules; never trims or rewrites."""
    if name == "" or name.strip() == "":
        return ProjectIssue(field_path="name", message_key="errors.projects.nameRequired")
    if len(name) > 100:
        return ProjectIssue(field_path="name", message_key="errors.projects.nameInvalid")
    if name != name.strip():
        return ProjectIssue(field_path="name", message_key="errors.projects.nameInvalid")
    if any(char in WINDOWS_RESERVED_CHARS for char in name):
        return ProjectIssue(field_path="name", message_key="errors.projects.nameInvalid")
    if any(ord(char) < 32 for char in name):
        return ProjectIssue(field_path="name", message_key="errors.projects.nameInvalid")
    if name in (".", ".."):
        return ProjectIssue(field_path="name", message_key="errors.projects.nameInvalid")
    if name.endswith("."):
        return ProjectIssue(field_path="name", message_key="errors.projects.nameInvalid")
    base = name.split(".")[0].upper()
    if base in RESERVED_BASENAMES:
        return ProjectIssue(field_path="name", message_key="errors.projects.nameInvalid")
    return None


def normalize_single_line(value: str) -> str:
    return " ".join(value.split())


def normalize_multi_line(value: str) -> str:
    lines = value.splitlines()
    while lines and lines[0].strip() == "":
        lines.pop(0)
    while lines and lines[-1].strip() == "":
        lines.pop()
    return "\n".join(lines)


def normalize_date(value: str) -> str:
    text = value.strip()
    if DATE_PATTERN.fullmatch(text) is None:
        raise ValueError("date must use YYYY-MM-DD")
    date.fromisoformat(text)
    return text


def normalize_datetime_hour(value: str) -> str:
    text = value.strip()
    if text == "":
        raise ValueError("datetime is empty")
    candidate = text.replace(" ", "T", 1) if " " in text and "T" not in text else text
    try:
        parsed = datetime.fromisoformat(candidate)
    except ValueError as error:
        raise ValueError("datetime must be parseable") from error
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=TAIPEI)
    taipei_value = parsed.astimezone(TAIPEI).replace(minute=0, second=0, microsecond=0)
    return taipei_value.isoformat()


def normalize_name_list(items: list[Any]) -> list[str]:
    normalized: list[str] = []
    for item in items:
        if not isinstance(item, str):
            raise ValueError("name list items must be strings")
        cleaned = normalize_single_line(item)
        if cleaned != "":
            normalized.append(cleaned)
    return normalized


@dataclass(frozen=True, slots=True)
class PeriodBounds:
    """A validated inspection period: both ends present as whole Taipei hours."""

    start: str
    end: str


def validate_period(
    start: str | None, end: str | None, field_path: str
) -> tuple[PeriodBounds | None, list[ProjectIssue]]:
    """Normalize a period pair to whole-hour Asia/Taipei values.

    Returns ``(None, [])`` when both ends are absent, which callers read as
    "no period". A partial pair is rejected because a valid period needs both
    ends, and an unparseable or end-before-start pair is rejected as invalid.
    """
    if start is None or start.strip() == "":
        if end is None or end.strip() == "":
            return None, []
        return None, [ProjectIssue(field_path, "errors.inspectionPeriod.incomplete")]
    if end is None or end.strip() == "":
        return None, [ProjectIssue(field_path, "errors.inspectionPeriod.incomplete")]
    # A date without a clock time is not a period; pickers always send both.
    if ":" not in start or ":" not in end:
        return None, [ProjectIssue(field_path, "errors.inspectionPeriod.invalid")]
    try:
        normalized_start = normalize_datetime_hour(start)
        normalized_end = normalize_datetime_hour(end)
    except ValueError:
        return None, [ProjectIssue(field_path, "errors.inspectionPeriod.invalid")]
    if datetime.fromisoformat(normalized_end) < datetime.fromisoformat(normalized_start):
        return None, [ProjectIssue(field_path, "errors.inspectionPeriod.endBeforeStart")]
    return PeriodBounds(start=normalized_start, end=normalized_end), []
