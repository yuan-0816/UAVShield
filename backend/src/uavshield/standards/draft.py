"""Normalization rules for editable inspection standard drafts."""

from uavshield.standards.models import Chapter, StandardDraftUpdate, TestItem
from uavshield.standards.validation import (
    CHAPTER_ID_PATTERN,
    DraftFieldError,
    normalize_identity,
    normalize_release_date,
    normalize_single_line,
)


def normalize_test_items(test_items: list[TestItem]) -> list[TestItem]:
    return [
        item.model_copy(
            update={
                "name": normalize_single_line(item.name),
                "purpose": item.purpose.strip(),
                "method": item.method.strip(),
                "criteria": [normalize_single_line(criterion) for criterion in item.criteria],
                "tool_source_ids": list(dict.fromkeys(item.tool_source_ids)),
            }
        )
        for item in test_items
    ]


def normalize_chapters(chapters: list[Chapter]) -> list[Chapter]:
    normalized: list[Chapter] = []
    for index, chapter in enumerate(chapters):
        if chapter.chapter_id and CHAPTER_ID_PATTERN.fullmatch(chapter.chapter_id) is None:
            raise DraftFieldError(
                f"chapters.{index}.chapter_id", "errors.standards.chapterIdInvalid"
            )
        normalized.append(
            chapter.model_copy(
                update={
                    "name": normalize_single_line(chapter.name),
                    "test_items": normalize_test_items(chapter.test_items),
                }
            )
        )
    return normalized


def normalize_draft(update: StandardDraftUpdate) -> StandardDraftUpdate:
    name, standard_id, version = normalize_identity(update.name, update.standard_id, update.version)
    return update.model_copy(
        update={
            "name": name,
            "standard_id": standard_id,
            "version": version,
            "release_date": normalize_release_date(update.release_date),
            "doc_moda_no": normalize_single_line(update.doc_moda_no),
            "doc_motc_no": normalize_single_line(update.doc_motc_no),
            "chapters": normalize_chapters(update.chapters),
        }
    )
