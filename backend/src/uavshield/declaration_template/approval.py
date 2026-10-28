"""Persistence for the approved self-declaration template baseline."""

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, ValidationError

from uavshield.declaration_template.scanner import CatalogFieldView
from uavshield.storage import write_json


class TemplateApprovalCorruptError(Exception):
    """Raised when the approval file cannot be read as a valid approval."""


class TemplateApprovalWriteError(Exception):
    """Raised when the approval cannot be written to disk."""


@dataclass(frozen=True, slots=True)
class TemplateApproval:
    path: str
    approved_at: str
    baseline_fields: list[dict[str, str]]
    catalog_hash: str


class _BaselineFieldDocument(BaseModel):
    field_id: str
    tag: str


class _ApprovalDocument(BaseModel):
    path: str
    approved_at: str
    baseline_fields: list[_BaselineFieldDocument]
    catalog_hash: str


def baseline_of(fields: list[CatalogFieldView]) -> tuple[list[dict[str, str]], str]:
    """Return (baseline_fields, catalog_hash) for the current catalog.

    baseline_fields stays minimal (field_id + tag) for display and backward
    compatibility with existing approval files. catalog_hash is the approval
    fingerprint (spec 80): it covers requirement, display name, field type,
    active state, and history tags so that any catalog change marks the
    approved template as needing update.
    """
    baseline = sorted(
        (
            {"field_id": view.field_id, "tag": tag}
            for view in fields
            for tag in [view.current_tag]
            if view.is_active
            and view.field_type in ("single_line_text", "multi_line_text")
            and tag is not None
            and tag != ""
        ),
        key=lambda item: item["field_id"],
    )
    fingerprint = sorted(
        (
            {
                "field_id": view.field_id,
                "tag": view.current_tag or "",
                "display_name": view.display_name,
                "field_type": view.field_type,
                "requirement": view.requirement,
                "is_active": view.is_active,
                "history_tags": sorted(view.history_tags),
            }
            for view in fields
            if view.current_tag not in (None, "")
            and view.field_type in ("single_line_text", "multi_line_text")
        ),
        key=lambda item: str(item["field_id"]),
    )
    digest = hashlib.sha256(
        json.dumps(fingerprint, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()
    return baseline, digest


class TemplateApprovalRepository:
    def __init__(self, data_dir: Path) -> None:
        self._path = data_dir / "declaration-template" / "approval.json"

    def read(self) -> TemplateApproval | None:
        if not self._path.is_file():
            return None
        try:
            document = _ApprovalDocument.model_validate(
                json.loads(self._path.read_text(encoding="utf-8"))
            )
        except OSError, json.JSONDecodeError, ValidationError:
            raise TemplateApprovalCorruptError from None
        if document.path == "" or document.approved_at == "" or document.catalog_hash == "":
            raise TemplateApprovalCorruptError
        return TemplateApproval(
            path=document.path,
            approved_at=document.approved_at,
            baseline_fields=[
                {"field_id": item.field_id, "tag": item.tag} for item in document.baseline_fields
            ],
            catalog_hash=document.catalog_hash,
        )

    def write(
        self,
        *,
        path: str,
        approved_at: str,
        baseline_fields: list[dict[str, str]],
        catalog_hash: str,
    ) -> TemplateApproval:
        try:
            write_json(
                self._path,
                {
                    "path": path,
                    "approved_at": approved_at,
                    "baseline_fields": baseline_fields,
                    "catalog_hash": catalog_hash,
                },
            )
        except OSError as error:
            raise TemplateApprovalWriteError from error
        approval = self.read()
        if approval is None:
            raise TemplateApprovalWriteError
        return approval
