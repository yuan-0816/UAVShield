"""Normalization rules for editable inspection standard drafts."""

from uavshield.standards.models import Chapter, StandardDraftUpdate
from uavshield.standards.validation import (
    CHAPTER_ID_PATTERN,
    DraftFieldError,
    normalize_identity,
    normalize_single_line,
)


def normalize_chapters(chapters: list[Chapter]) -> list[Chapter]:
    normalized: list[Chapter] = []
    for index, chapter in enumerate(chapters):
        if chapter.chapter_id and CHAPTER_ID_PATTERN.fullmatch(chapter.chapter_id) is None:
            raise DraftFieldError(
                f"chapters.{index}.chapter_id", "errors.standards.chapterIdInvalid"
            )
        normalized.append(chapter.model_copy(update={"name": normalize_single_line(chapter.name)}))
    return normalized


def normalize_draft(update: StandardDraftUpdate) -> StandardDraftUpdate:
    name, standard_id, version = normalize_identity(update.name, update.standard_id, update.version)
    return update.model_copy(
        update={
            "name": name,
            "standard_id": standard_id,
            "version": version,
            "chapters": normalize_chapters(update.chapters),
        }
    )
