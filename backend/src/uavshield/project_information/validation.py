"""Whole-catalog validation for project information groups and general fields."""

import re
from dataclasses import dataclass

from uavshield.project_information.models import ProjectInfoCatalog, ProjectInfoCatalogUpdate

ID_PATTERN = re.compile(r"^[a-z0-9._]+$")
ALLOWED_FIELD_TYPES = {
    "single_line_text",
    "multi_line_text",
    "date",
    "datetime_hour",
    "name_list",
}
ALLOWED_REQUIREMENTS = {"required_on_create", "required_before_report", "optional"}
TEXT_FIELD_TYPES = {"single_line_text", "multi_line_text"}
MAX_DISPLAY_NAME_LENGTH = 100


@dataclass(frozen=True, slots=True)
class CatalogIssue:
    field_path: str
    message_key: str
    params: dict[str, str] | None = None


def _display_name_issue(value: str, *, prefix: str, kind: str) -> CatalogIssue | None:
    if value == "":
        return CatalogIssue(
            field_path=prefix,
            message_key=f"errors.projectInformation.{kind}NameRequired",
        )
    if len(value) > MAX_DISPLAY_NAME_LENGTH:
        return CatalogIssue(
            field_path=prefix,
            message_key=f"errors.projectInformation.{kind}NameInvalid",
        )
    if value != value.strip():
        return CatalogIssue(
            field_path=prefix,
            message_key=f"errors.projectInformation.{kind}NameInvalid",
        )
    return None


def _id_issues(value: str, *, prefix: str, kind: str, seen: dict[str, str]) -> list[CatalogIssue]:
    if value == "":
        return [
            CatalogIssue(
                field_path=prefix,
                message_key=f"errors.projectInformation.{kind}IdRequired",
            )
        ]
    if ID_PATTERN.fullmatch(value) is None:
        return [
            CatalogIssue(
                field_path=prefix,
                message_key=f"errors.projectInformation.{kind}IdInvalid",
            )
        ]
    if value in seen:
        return [
            CatalogIssue(
                field_path=prefix,
                message_key=f"errors.projectInformation.{kind}IdDuplicate",
            )
        ]
    seen[value] = prefix
    return []


def _tag_format_issue(tag: str | None, *, prefix: str) -> CatalogIssue | None:
    if tag is None or tag == "":
        return None
    if tag.strip() == "" or tag != tag.strip():
        return CatalogIssue(
            field_path=prefix,
            message_key="errors.projectInformation.declarationTagInvalid",
        )
    return None


def validate_catalog_update(
    update: ProjectInfoCatalogUpdate, old: ProjectInfoCatalog | None = None
) -> list[CatalogIssue]:
    issues: list[CatalogIssue] = []
    seen_group_ids: dict[str, str] = {}
    seen_group_names: dict[str, str] = {}
    seen_field_ids: dict[str, str] = {}
    seen_tag_owners: dict[str, str] = {}

    for group_index, group in enumerate(update.groups):
        group_path = f"groups.{group_index}"
        issues.extend(
            _id_issues(
                group.id,
                prefix=f"{group_path}.id",
                kind="group",
                seen=seen_group_ids,
            )
        )
        name_issue = _display_name_issue(
            group.display_name, prefix=f"{group_path}.display_name", kind="group"
        )
        if name_issue is not None:
            issues.append(name_issue)
        elif group.display_name in seen_group_names:
            issues.append(
                CatalogIssue(
                    field_path=f"{group_path}.display_name",
                    message_key="errors.projectInformation.groupNameDuplicate",
                )
            )
        else:
            seen_group_names[group.display_name] = group_path

        seen_field_names: dict[str, str] = {}
        for field_index, field in enumerate(group.fields):
            field_path = f"{group_path}.fields.{field_index}"
            issues.extend(
                _id_issues(
                    field.id,
                    prefix=f"{field_path}.id",
                    kind="field",
                    seen=seen_field_ids,
                )
            )
            field_name_issue = _display_name_issue(
                field.display_name,
                prefix=f"{field_path}.display_name",
                kind="field",
            )
            if field_name_issue is not None:
                issues.append(field_name_issue)
            elif field.display_name in seen_field_names:
                issues.append(
                    CatalogIssue(
                        field_path=f"{field_path}.display_name",
                        message_key="errors.projectInformation.fieldNameDuplicate",
                    )
                )
            else:
                seen_field_names[field.display_name] = field_path

            if field.field_type not in ALLOWED_FIELD_TYPES:
                issues.append(
                    CatalogIssue(
                        field_path=f"{field_path}.field_type",
                        message_key="errors.projectInformation.fieldTypeInvalid",
                    )
                )

            if field.requirement not in ALLOWED_REQUIREMENTS:
                issues.append(
                    CatalogIssue(
                        field_path=f"{field_path}.requirement",
                        message_key="errors.projectInformation.requirementInvalid",
                    )
                )

            current_tag = field.declaration_tag if field.declaration_tag != "" else None
            tag_issue = _tag_format_issue(
                field.declaration_tag, prefix=f"{field_path}.declaration_tag"
            )
            if tag_issue is not None:
                issues.append(tag_issue)

            if (
                current_tag is not None
                and field.field_type in ALLOWED_FIELD_TYPES
                and field.field_type not in TEXT_FIELD_TYPES
            ):
                issues.append(
                    CatalogIssue(
                        field_path=f"{field_path}.declaration_tag",
                        message_key="errors.projectInformation.declarationTagTypeInvalid",
                    )
                )

            candidates: list[tuple[str, str]] = []
            if current_tag is not None:
                candidates.append((current_tag, f"{field_path}.declaration_tag"))
            for history_index, history_tag in enumerate(field.declaration_tag_history):
                history_path = f"{field_path}.declaration_tag_history.{history_index}"
                history_issue = _tag_format_issue(history_tag, prefix=history_path)
                if history_issue is not None:
                    issues.append(history_issue)
                if history_tag != "":
                    candidates.append((history_tag, history_path))

            for tag_value, tag_path in candidates:
                owner = seen_tag_owners.get(tag_value)
                if owner is None:
                    seen_tag_owners[tag_value] = field.id
                elif owner != field.id:
                    issues.append(
                        CatalogIssue(
                            field_path=tag_path,
                            message_key="errors.projectInformation.declarationTagDuplicate",
                            params={"tag": tag_value},
                        )
                    )

    if old is not None:
        old_ids: set[str] = set()
        for old_group in old.groups:
            for old_field in old_group.fields:
                old_ids.add(old_field.id)
        new_ids: set[str] = set()
        for group in update.groups:
            for field in group.fields:
                if field.id != "":
                    new_ids.add(field.id)
        for missing_id in sorted(old_ids - new_ids):
            if missing_id == "":
                continue
            issues.append(
                CatalogIssue(
                    field_path="groups",
                    message_key="errors.projectInformation.fieldDeleted",
                    params={"fieldId": missing_id},
                )
            )

    return issues
