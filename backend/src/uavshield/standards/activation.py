"""Complete-standard validation rules applied when a version is activated."""

from dataclasses import dataclass, field

from uavshield.standards.models import StandardDocument
from uavshield.standards.validation import (
    CHAPTER_ID_PATTERN,
    STANDARD_ID_PATTERN,
    TEST_ITEM_ID_PATTERN,
    VERSION_PATTERN,
    is_valid_release_date,
    normalize_release_date,
    normalize_single_line,
)


@dataclass(frozen=True, slots=True)
class StandardIssue:
    field_path: str
    message_key: str
    params: dict[str, str] = field(default_factory=dict[str, str])


def validate_for_activation(
    document: StandardDocument, other_documents: list[StandardDocument]
) -> list[StandardIssue]:
    issues: list[StandardIssue] = []
    issues.extend(_identity_issues(document, other_documents))
    issues.extend(_metadata_issues(document))
    issues.extend(_chapter_issues(document))
    return issues


def _identity_issues(
    document: StandardDocument, other_documents: list[StandardDocument]
) -> list[StandardIssue]:
    issues: list[StandardIssue] = []
    others = [
        other
        for other in other_documents
        if other.standard_version_id != document.standard_version_id
    ]

    if normalize_single_line(document.name) == "":
        issues.append(StandardIssue("name", "errors.standards.nameRequired"))
    if document.standard_id == "":
        issues.append(StandardIssue("standard_id", "errors.standards.standardIdRequired"))
    elif STANDARD_ID_PATTERN.fullmatch(document.standard_id) is None:
        issues.append(StandardIssue("standard_id", "errors.standards.standardIdInvalid"))
    elif document.copied_from_standard_version_id is None and any(
        other.standard_id == document.standard_id
        and other.copied_from_standard_version_id != document.standard_version_id
        for other in others
    ):
        issues.append(StandardIssue("standard_id", "errors.standards.standardIdExisting"))

    if document.version == "":
        issues.append(StandardIssue("version", "errors.standards.versionRequired"))
    elif VERSION_PATTERN.fullmatch(document.version) is None:
        issues.append(StandardIssue("version", "errors.standards.versionInvalid"))
    elif any(
        other.standard_id == document.standard_id and other.version == document.version
        for other in others
    ):
        issues.append(StandardIssue("version", "errors.standards.versionDuplicate"))

    return issues


def _metadata_issues(document: StandardDocument) -> list[StandardIssue]:
    issues: list[StandardIssue] = []
    release_date = normalize_release_date(document.release_date)
    if release_date == "":
        issues.append(StandardIssue("release_date", "errors.standards.releaseDateRequired"))
    elif not is_valid_release_date(release_date):
        issues.append(StandardIssue("release_date", "errors.standards.releaseDateInvalid"))
    if normalize_single_line(document.doc_moda_no) == "":
        issues.append(StandardIssue("doc_moda_no", "errors.standards.docModaNoRequired"))
    if normalize_single_line(document.doc_motc_no) == "":
        issues.append(StandardIssue("doc_motc_no", "errors.standards.docMotcNoRequired"))
    return issues


def _chapter_issues(document: StandardDocument) -> list[StandardIssue]:
    if not document.chapters:
        return [StandardIssue("chapters", "errors.standards.chapterRequired")]

    issues: list[StandardIssue] = []
    seen_chapter_ids: set[str] = set()
    seen_test_item_ids: set[str] = set()

    for chapter_index, chapter in enumerate(document.chapters):
        chapter_path = f"chapters.{chapter_index}"
        chapter_id = chapter.chapter_id

        if chapter_id == "":
            issues.append(
                StandardIssue(f"{chapter_path}.chapter_id", "errors.standards.chapterIdRequired")
            )
        elif CHAPTER_ID_PATTERN.fullmatch(chapter_id) is None:
            issues.append(
                StandardIssue(f"{chapter_path}.chapter_id", "errors.standards.chapterIdInvalid")
            )
        elif chapter_id in seen_chapter_ids:
            issues.append(
                StandardIssue(
                    f"{chapter_path}.chapter_id",
                    "errors.standards.chapterIdDuplicate",
                    {"chapterId": chapter_id},
                )
            )
        else:
            seen_chapter_ids.add(chapter_id)

        if normalize_single_line(chapter.name) == "":
            issues.append(
                StandardIssue(f"{chapter_path}.name", "errors.standards.chapterNameRequired")
            )

        if not chapter.test_items:
            issues.append(
                StandardIssue(
                    f"{chapter_path}.test_items", "errors.standards.chapterTestItemRequired"
                )
            )
            continue

        for item_index, item in enumerate(chapter.test_items):
            item_path = f"{chapter_path}.test_items.{item_index}"
            test_item_id = item.test_item_id

            if test_item_id == "":
                issues.append(
                    StandardIssue(
                        f"{item_path}.test_item_id", "errors.standards.testItemIdRequired"
                    )
                )
            elif TEST_ITEM_ID_PATTERN.fullmatch(test_item_id) is None:
                issues.append(
                    StandardIssue(f"{item_path}.test_item_id", "errors.standards.testItemIdInvalid")
                )
            elif test_item_id in seen_test_item_ids:
                issues.append(
                    StandardIssue(
                        f"{item_path}.test_item_id",
                        "errors.standards.testItemIdDuplicate",
                        {"testItemId": test_item_id},
                    )
                )
            else:
                seen_test_item_ids.add(test_item_id)

            if normalize_single_line(item.name) == "":
                issues.append(
                    StandardIssue(f"{item_path}.name", "errors.standards.testItemNameRequired")
                )
            if not item.targets:
                issues.append(
                    StandardIssue(f"{item_path}.targets", "errors.standards.targetsRequired")
                )
            if item.purpose.strip() == "":
                issues.append(
                    StandardIssue(f"{item_path}.purpose", "errors.standards.purposeRequired")
                )
            if item.method.strip() == "":
                issues.append(
                    StandardIssue(f"{item_path}.method", "errors.standards.methodRequired")
                )

            if not item.criteria:
                issues.append(
                    StandardIssue(f"{item_path}.criteria", "errors.standards.criterionRequired")
                )
            for criterion_index, criterion in enumerate(item.criteria):
                if normalize_single_line(criterion) == "":
                    issues.append(
                        StandardIssue(
                            f"{item_path}.criteria.{criterion_index}",
                            "errors.standards.criterionRequired",
                        )
                    )

    return issues
