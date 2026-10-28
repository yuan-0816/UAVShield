"""Text-only errata rules for structure-locked inspection standards."""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol

from uavshield.standards.models import Chapter, StandardDocument, StandardErrata, TestItem
from uavshield.standards.validation import normalize_single_line


class TextChange(Protocol):
    old: str
    new: str


@dataclass(frozen=True, slots=True)
class ErrataIssue:
    field_path: str
    message_key: str
    params: dict[str, str] = field(default_factory=dict[str, str])


class StandardErrataValidationError(Exception):
    """Raised when errata would leave its approved scope or target stale text."""

    def __init__(self, issues: list[ErrataIssue]) -> None:
        super().__init__("standard errata is not valid")
        self.issues = issues


class StandardErrataEmptyError(Exception):
    """Raised when no submitted errata value actually changes the standard."""


def apply_errata(
    document: StandardDocument, errata: StandardErrata, corrected_at: datetime
) -> StandardDocument:
    issues: list[ErrataIssue] = []

    name = document.name
    if errata.name is not None:
        corrected_name = _changed_text(
            errata.name, document.name, "name", multiline=False, issues=issues
        )
        if corrected_name is not None:
            name = corrected_name

    chapter_indexes = {chapter.chapter_id: index for index, chapter in enumerate(document.chapters)}
    chapter_names: dict[int, str] = {}
    item_texts: dict[tuple[int, int], dict[str, str]] = {}
    criterion_texts: dict[tuple[int, int, int], str] = {}

    for chapter_change in errata.chapters:
        chapter_index = chapter_indexes.get(chapter_change.chapter_id)
        if chapter_index is None:
            issues.append(
                ErrataIssue(
                    "chapters",
                    "errors.standards.errataChapterUnknown",
                    {"chapterId": chapter_change.chapter_id},
                )
            )
            continue
        chapter = document.chapters[chapter_index]

        if chapter_change.name is not None:
            corrected_chapter_name = _changed_text(
                chapter_change.name,
                chapter.name,
                f"chapters.{chapter_index}.name",
                multiline=False,
                issues=issues,
            )
            if corrected_chapter_name is not None:
                chapter_names[chapter_index] = corrected_chapter_name

        item_indexes = {item.test_item_id: index for index, item in enumerate(chapter.test_items)}
        for item_change in chapter_change.test_items:
            item_index = item_indexes.get(item_change.test_item_id)
            if item_index is None:
                issues.append(
                    ErrataIssue(
                        f"chapters.{chapter_index}.test_items",
                        "errors.standards.errataTestItemUnknown",
                        {"testItemId": item_change.test_item_id},
                    )
                )
                continue
            item = chapter.test_items[item_index]
            item_path = f"chapters.{chapter_index}.test_items.{item_index}"
            changes: dict[str, str] = {}

            for field_name, change, multiline in (
                ("name", item_change.name, False),
                ("purpose", item_change.purpose, True),
                ("method", item_change.method, True),
            ):
                if change is None:
                    continue
                corrected = _changed_text(
                    change,
                    getattr(item, field_name),
                    f"{item_path}.{field_name}",
                    multiline=multiline,
                    issues=issues,
                )
                if corrected is not None:
                    changes[field_name] = corrected

            for criterion_change in item_change.criteria:
                if not 0 <= criterion_change.index < len(item.criteria):
                    issues.append(
                        ErrataIssue(
                            f"{item_path}.criteria",
                            "errors.standards.errataCriterionUnknown",
                            {"criterion": str(criterion_change.index)},
                        )
                    )
                    continue
                corrected_criterion = _changed_text(
                    criterion_change,
                    item.criteria[criterion_change.index],
                    f"{item_path}.criteria.{criterion_change.index}",
                    multiline=False,
                    issues=issues,
                )
                if corrected_criterion is not None:
                    criterion_texts[(chapter_index, item_index, criterion_change.index)] = (
                        corrected_criterion
                    )

            if changes:
                item_texts[(chapter_index, item_index)] = changes

    if issues:
        raise StandardErrataValidationError(issues)

    if name == document.name and not chapter_names and not item_texts and not criterion_texts:
        raise StandardErrataEmptyError

    return document.model_copy(
        update={
            "name": name,
            "chapters": _corrected_chapters(
                document.chapters, chapter_names, item_texts, criterion_texts
            ),
            "last_corrected_at": corrected_at,
        }
    )


def _changed_text(
    change: TextChange,
    current: str,
    field_path: str,
    *,
    multiline: bool,
    issues: list[ErrataIssue],
) -> str | None:
    old = change.old
    new = change.new
    if old != current:
        issues.append(ErrataIssue(field_path, "errors.standards.errataOutdated"))
        return None
    normalized = new.strip() if multiline else normalize_single_line(new)
    if normalized == "":
        issues.append(ErrataIssue(field_path, "errors.standards.errataValueRequired"))
        return None
    if normalized == current:
        return None
    return normalized


def _corrected_chapters(
    chapters: list[Chapter],
    chapter_names: dict[int, str],
    item_texts: dict[tuple[int, int], dict[str, str]],
    criterion_texts: dict[tuple[int, int, int], str],
) -> list[Chapter]:
    corrected: list[Chapter] = []
    for chapter_index, chapter in enumerate(chapters):
        items: list[TestItem] = []
        for item_index, item in enumerate(chapter.test_items):
            criteria = [
                criterion_texts.get((chapter_index, item_index, criterion_index), criterion)
                for criterion_index, criterion in enumerate(item.criteria)
            ]
            items.append(
                item.model_copy(
                    update={
                        **item_texts.get((chapter_index, item_index), {}),
                        "criteria": criteria,
                    }
                )
            )
        corrected.append(
            chapter.model_copy(
                update={
                    "name": chapter_names.get(chapter_index, chapter.name),
                    "test_items": items,
                }
            )
        )
    return corrected
