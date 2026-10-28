"""Application service for self-declaration template selection and scanning."""

from pathlib import Path

from uavshield.declaration_template.models import (
    TemplateScanIssue,
    TemplateScanResponse,
    TemplateScanRow,
)
from uavshield.declaration_template.repository import (
    DeclarationTemplateRepository,
    TemplateFileMissingError,
    TemplatePathInvalidError,
    TemplateSelectionCorruptError,
    validate_template_path,
)
from uavshield.declaration_template.scanner import (
    CatalogFieldView,
    TemplateParseError,
    TemplateScanResult,
    scan_declaration_template,
)
from uavshield.project_information.repository import (
    ProjectInfoCorruptError,
    ProjectInfoRepository,
)


class TemplateNotSelectedError(Exception):
    """Raised when scanning without a saved template path."""


class TemplateMissingError(Exception):
    """Raised when the saved template file no longer exists."""


class TemplateUnreadableError(Exception):
    """Raised when the saved template cannot be parsed as DOCX."""


class DeclarationTemplateService:
    def __init__(
        self,
        template_repository: DeclarationTemplateRepository,
        catalog_repository: ProjectInfoRepository,
    ) -> None:
        self._templates = template_repository
        self._catalog = catalog_repository

    def get_selection(self) -> tuple[Path | None, bool]:
        try:
            saved = self._templates.get_path()
        except TemplateSelectionCorruptError:
            raise
        if saved is None:
            return None, False
        try:
            resolved = validate_template_path(str(saved))
        except TemplatePathInvalidError:
            return saved, False
        except TemplateFileMissingError:
            return saved, False
        return resolved, True

    def save_selection(self, raw: str) -> Path:
        return self._templates.save_path(raw)

    def scan_saved(self) -> tuple[Path, TemplateScanResult]:
        try:
            saved = self._templates.get_path()
        except TemplateSelectionCorruptError as error:
            raise TemplateUnreadableError from error
        if saved is None:
            raise TemplateNotSelectedError
        try:
            resolved = validate_template_path(str(saved))
        except TemplateFileMissingError as error:
            raise TemplateMissingError from error
        except TemplatePathInvalidError as error:
            raise TemplateUnreadableError from error
        try:
            catalog = self._catalog.get()
        except ProjectInfoCorruptError as error:
            raise TemplateUnreadableError from error
        fields = [
            CatalogFieldView(
                field_id=field.id,
                display_name=field.display_name,
                field_type=field.field_type,
                is_active=field.is_active,
                current_tag=field.declaration_tag,
                history_tags=list(field.declaration_tag_history),
            )
            for group in catalog.groups
            for field in group.fields
        ]
        try:
            result = scan_declaration_template(resolved, fields)
        except TemplateParseError as error:
            raise TemplateUnreadableError from error
        return resolved, result


def to_scan_response(path: Path, result: TemplateScanResult) -> TemplateScanResponse:
    return TemplateScanResponse(
        path=str(path),
        rows=[
            TemplateScanRow(
                field_id=row.field_id,
                display_name=row.display_name,
                tag=row.tag,
                expected_count=row.expected_count,
                actual_count=row.actual_count,
                control_type=row.control_type,
                sync_status=row.sync_status,
                text_status=row.text_status,
                status=row.status,
                nearby_text=row.nearby_text,
            )
            for row in result.rows
        ],
        issues=[
            TemplateScanIssue(kind=issue.kind, tag=issue.tag, detail=dict(issue.detail))
            for issue in result.issues
        ],
        nested_detected=result.nested_detected,
        valid=result.valid,
    )
