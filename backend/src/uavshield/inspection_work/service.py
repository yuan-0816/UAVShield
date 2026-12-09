"""Deep domain module for inspection work: the validation and persistence boundary.

Route handlers only translate HTTP input/output; every rule about which
inspection target works may exist, how they are addressed, and when project.json
may be rewritten lives here.
"""

from __future__ import annotations

import contextlib
import os
import threading
import uuid
from collections.abc import Callable, Sequence
from contextlib import AbstractContextManager
from datetime import datetime
from pathlib import Path
from typing import Any, BinaryIO, Literal, Protocol, cast

from uavshield import image_pipeline
from uavshield.image_content import ServedImage, resolve_image_variant
from uavshield.inspection_work.completion import collect_completion_problems
from uavshield.inspection_work.field_tokens import (
    field_ids_in,
    figure_ids_in,
    normalize_node_text,
    remap_tokens,
)
from uavshield.inspection_work.flow_validation import collect_flow_problems
from uavshield.inspection_work.image_edit import (
    normalize_figure_edits,
    validate_image_edit,
)
from uavshield.inspection_work.judgment import (
    compute_working_result,
    validate_condition_values,
)
from uavshield.inspection_work.material_storage import (
    MaterialPathInvalidError,
    MaterialStorage,
    MaterialTooLargeError,
    MaterialWriteError,
    classify_upload,
    media_extension,
    restore_entry_name,
    safe_suffix,
    scan_target_folder,
    size_limit,
    trash_entry_name,
)
from uavshield.inspection_work.models import (
    MAX_FIELD_NAME_LENGTH,
    MAX_MATERIAL_DESCRIPTION_LENGTH,
    MAX_NOTE_LENGTH,
    NODE_WIDTH_MAX,
    NODE_WIDTH_MIN,
    BlockingUpload,
    CompletionProblem,
    InspectionAnswerRequest,
    InspectionCanvasCommandRequest,
    InspectionCanvasNode,
    InspectionChapterNav,
    InspectionChapterProgress,
    InspectionConnection,
    InspectionDecisionOption,
    InspectionFieldCreateRequest,
    InspectionFieldDefinition,
    InspectionFieldDeleteRequest,
    InspectionFieldReference,
    InspectionFieldsResponse,
    InspectionFieldUpdateRequest,
    InspectionFieldView,
    InspectionFigureGroup,
    InspectionFigureGroupCreateRequest,
    InspectionFigureGroupDeleteRequest,
    InspectionFigureUsage,
    InspectionFigureUsageCreateRequest,
    InspectionFigureUsageDeleteRequest,
    InspectionFlowProblemsResponse,
    InspectionMaterialConfirmMissingRequest,
    InspectionMaterialCopyRequest,
    InspectionMaterialDeleteRequest,
    InspectionMaterialDescriptionRequest,
    InspectionMaterialListResponse,
    InspectionMaterialPurgeRequest,
    InspectionMaterialRecord,
    InspectionMaterialRestoreRequest,
    InspectionMaterialTrashListResponse,
    InspectionMode,
    InspectionModeSwitchRequest,
    InspectionPeriod,
    InspectionProgressOverview,
    InspectionScenario,
    InspectionScenarioCommandRequest,
    InspectionScenarioConnectionDeleteRequest,
    InspectionScenarioConnectionRequest,
    InspectionScenarioDeleteRequest,
    InspectionScenarioFieldCreateRequest,
    InspectionScenarioFieldDeleteRequest,
    InspectionScenarioFieldUpdateRequest,
    InspectionScenarioFieldView,
    InspectionScenarioNodeDeleteRequest,
    InspectionScenarioNodeRequest,
    InspectionScenarioOptionDeleteRequest,
    InspectionScenarioOptionRequest,
    InspectionScenarioOrderRequest,
    InspectionStatusCommandRequest,
    InspectionStructureCopyImpact,
    InspectionStructureCopyRequest,
    InspectionTargetProgress,
    InspectionTestItemNav,
    InspectionTestItemWork,
    InspectionWorkData,
    InspectionWorkResponse,
    InspectionWorkSaveRequest,
    InspectionWorkspaceResponse,
    InspectionWorkSummary,
    MaterialDerivedStatus,
    MaterialKind,
    MaterialPresence,
    MaterialRecordData,
    MaterialTrashRecord,
    ResultType,
    ScenarioDeleteImpact,
    ScenarioMaterialUsage,
    TargetMaterials,
    WorkStatus,
    WorkTarget,
    WorkToolState,
)
from uavshield.inspection_work.period import effective_period, has_period_values
from uavshield.project_locks import project_lock
from uavshield.projects.models import ProjectDocument
from uavshield.projects.service import (
    ProjectPathInvalidError,
    ProjectStandardCorruptError,
    ProjectStandardMissingError,
    load_project_document,
    resolve_project_path,
)
from uavshield.projects.validation import (
    TAIPEI,
    ProjectIssue,
    normalize_single_line,
    validate_period,
)
from uavshield.standards.models import StandardDocument, TestItem
from uavshield.standards.repository import (
    StandardCorruptError,
    StandardNotFoundError,
    StandardsRepository,
)
from uavshield.storage import write_json


class InspectionWorkNotFoundError(Exception):
    """The addressed test item or inspection target work does not exist."""


class InspectionWorkRevisionConflictError(Exception):
    def __init__(self, expected: int, actual: int) -> None:
        super().__init__("inspection work revision is outdated")
        self.expected = expected
        self.actual = actual


class InspectionWorkInvalidError(Exception):
    def __init__(self, issues: list[ProjectIssue]) -> None:
        super().__init__("inspection work payload is invalid")
        self.issues = issues


class InspectionWorkInactiveError(Exception):
    """The addressed work exists but is not enabled under the current mode."""


class InspectionWorkCompletedError(Exception):
    """A completed work keeps its content locked until it is reopened."""


class InspectionWorkIncompleteError(Exception):
    """Completion validation failed; every gap of the saved work is reported."""

    def __init__(self, problems: list[CompletionProblem]) -> None:
        super().__init__("inspection work is incomplete")
        self.problems = problems


class BlockingUploadLike(Protocol):
    """The upload fields completion needs; the registry owns the real job."""

    upload_id: str
    original_filename: str
    status: str
    source: str


CompletionGuard = Callable[
    [str, str, WorkTarget],
    AbstractContextManager[Sequence[BlockingUploadLike]],
]


def _no_blocking_uploads(
    project_path: str, test_item_id: str, target: WorkTarget
) -> AbstractContextManager[Sequence[BlockingUploadLike]]:
    return contextlib.nullcontext(())


class InspectionWorkUploadsPendingError(Exception):
    """Completion found unfinished uploads fixed to this destination."""

    def __init__(self, jobs: Sequence[BlockingUploadLike]) -> None:
        super().__init__("inspection work has unfinished uploads")
        self.jobs = [
            BlockingUpload(
                upload_id=job.upload_id,
                original_filename=job.original_filename,
                status=job.status,
                source=job.source,
            )
            for job in jobs
        ]


class InspectionWorkNotCompletedError(Exception):
    """Reopen was asked for a work that is not completed."""


class InspectionModeNotApplicableError(Exception):
    """Only test items that apply to both UAV and GCS can switch mode."""


class InspectionCopyPairInvalidError(Exception):
    """The named source and destination are not one of the two copy directions."""


class InspectionCopyTargetOccupiedError(Exception):
    """The destination holds content, so a plain copy must not replace it."""


class InspectionWorkPeriodLockedError(Exception):
    """A completed work keeps its period until the work is reopened."""


class InspectionWorkWriteError(Exception):
    pass


class InspectionFieldNotFoundError(Exception):
    """The addressed field definition does not exist in its scope."""


class InspectionFieldInUseError(Exception):
    """The field still has references, so deleting it would strand them."""

    def __init__(self, locations: list[str]) -> None:
        super().__init__("field is still referenced")
        self.locations = locations


class InspectionFieldConfirmRequiredError(Exception):
    """Deleting a field that still holds a value needs explicit confirmation."""


class InspectionFigureGroupNotFoundError(Exception):
    """The addressed report figure group does not exist in this work."""


class InspectionFigureUsageNotFoundError(Exception):
    """The addressed figure usage position does not exist in this work."""


class InspectionFigureGroupInUseError(Exception):
    """A figure group still referenced by text cannot be deleted (ticket 17)."""

    def __init__(self, locations: list[str]) -> None:
        super().__init__("figure group is still referenced")
        self.locations = locations


class StructureCommandRequest(Protocol):
    """Fields every canvas structure command shares for lock/revision handling."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int


class MaterialNotFoundError(Exception):
    """The addressed material does not exist for this target work."""


class MaterialDimensionsTooLargeError(Exception):
    """The uploaded photo is longer than the accepted long edge."""


class MaterialDescriptionInvalidError(Exception):
    """The edited material description does not satisfy the naming rules."""


class MaterialNotMissingError(Exception):
    """The addressed material still exists, so its loss cannot be confirmed."""


class MaterialInUseError(Exception):
    """A photo still referenced by figure groups or steps cannot be deleted."""

    def __init__(self, usages: list[str]) -> None:
        super().__init__("material is still referenced")
        self.usages = usages


class MaterialPurgeConfirmRequiredError(Exception):
    """Permanent deletion is only allowed after an explicit confirmation."""


class ScenarioDeleteConfirmRequiredError(Exception):
    """A data-bearing scenario cannot be deleted without explicit confirmation."""


class MaterialCopySameTargetError(Exception):
    """A cross-target copy must name a destination other than the source."""


class MaterialCopySourceInvalidError(Exception):
    """The source material has no physical file, so nothing can be copied."""


def format_material_display_name(kind: MaterialKind, serial: int, description: str) -> str:
    """Fixed prefix, three digit serial, editable description; no item or target."""
    prefix = "照片" if kind == "photo" else "檔案"
    base = f"{prefix}_{serial:03d}"
    return f"{base}_{description}" if description else base


def next_material_serial(bucket: dict[str, MaterialRecordData]) -> int:
    """Serials increase independently per test item, target, and kind."""
    return max((record.serial for record in bucket.values()), default=0) + 1


def stored_suffix(kind: MaterialKind, media: str, original_filename: str) -> str:
    if kind == "photo":
        return media_extension(media)
    return safe_suffix(original_filename)


def stored_content_version(storage: MaterialStorage, record: MaterialRecordData) -> str | None:
    """The content version of one stored material, None when the file is gone."""
    try:
        path = storage.resolve(record.relative_path)
    except MaterialPathInvalidError:
        return None
    return image_pipeline.content_version(path) or None


def record_response(
    record: MaterialRecordData,
    kind: MaterialKind,
    content_version: str | None,
    derived_status: MaterialDerivedStatus | None = None,
) -> InspectionMaterialRecord:
    return InspectionMaterialRecord(
        material_id=record.material_id,
        kind=kind,
        serial=record.serial,
        display_name=record.display_name,
        description=record.description,
        original_filename=record.original_filename,
        size_bytes=record.size_bytes,
        content_type=record.content_type,
        presence=record.presence,
        used=bool(record.usage_ids),
        content_version=content_version,
        derived_status=derived_status if kind == "photo" else None,
    )


def stored_derived_status(
    storage: MaterialStorage, record: MaterialRecordData, kind: MaterialKind
) -> MaterialDerivedStatus | None:
    """Derivative state of one stored photo, or None for files or a lost file."""
    if kind != "photo":
        return None
    try:
        path = storage.resolve(record.relative_path)
    except MaterialPathInvalidError:
        return None
    if not path.is_file():
        return None
    return image_pipeline.derivative_state(path)


def sorted_records(
    bucket: dict[str, MaterialRecordData],
    kind: MaterialKind,
    storage: MaterialStorage,
) -> list[InspectionMaterialRecord]:
    ordered = sorted(bucket.values(), key=lambda record: record.serial)
    return [
        record_response(
            record,
            kind,
            stored_content_version(storage, record),
            stored_derived_status(storage, record, kind),
        )
        for record in ordered
    ]


def default_mode(item: TestItem) -> InspectionMode | None:
    """Dual-target test items start with split inspection; single-target items have no mode."""
    return "separate" if len(item.targets) > 1 else None


def next_status(
    status: WorkStatus,
    note: str,
    period: InspectionPeriod | None = None,
    structure_changed: bool = False,
    tools_state: WorkToolState = "unconfirmed",
    judgment_content: bool = False,
) -> WorkStatus:
    """Saving actual content, structure, or tool confirmation starts a work.

    Deleting content never resets it. A recorded period counts as content;
    confirming tool usage, N/A, a checked condition or the not-applicable
    choice counts as content as well; staying unconfirmed with a blank note,
    unchanged structure and untouched judgment never starts a work.
    """
    if status == "not_started" and (
        note
        or has_period_values(period)
        or structure_changed
        or tools_state != "unconfirmed"
        or judgment_content
    ):
        return "in_progress"
    return status


def structure_signature(
    common_steps: list[InspectionCanvasNode], scenarios: list[InspectionScenario]
) -> tuple[Any, ...]:
    """Layout-independent canvas content used to detect real structure edits."""
    return (
        tuple(_node_signature(node) for node in common_steps),
        tuple(
            (
                scenario.scenario_id,
                scenario.name,
                tuple(sorted((field_id, d.name) for field_id, d in scenario.fields.items())),
                tuple(sorted(scenario.field_values.items())),
                tuple(_node_signature(node) for node in scenario.nodes),
                tuple(_connection_signature(connection) for connection in scenario.connections),
                tuple(sorted(scenario.answers.items())),
            )
            for scenario in scenarios
        ),
    )


def _node_signature(node: InspectionCanvasNode) -> tuple[Any, ...]:
    position = None if node.position is None else (node.position.x, node.position.y)
    return (
        node.node_id,
        node.kind,
        node.text,
        node.result_type,
        node.question,
        tuple((option.option_id, option.text) for option in node.options),
        node.width,
        position,
    )


def _connection_signature(connection: InspectionConnection) -> tuple[Any, ...]:
    return (
        connection.connection_id,
        connection.source_node_id,
        connection.target_node_id,
        connection.source_handle,
        connection.target_handle,
        connection.source_option_id,
    )


def validate_canvas(
    common_steps: list[InspectionCanvasNode], scenarios: list[InspectionScenario]
) -> list[ProjectIssue]:
    """Canvas rules: unique ids/names, node kinds, result types, legal links.

    Scenario names are unique per work after normalization, ignoring case,
    among the scenarios that currently participate in the inspection; a
    scenario moved out may keep a duplicated name until it is restored.
    Blank names are allowed while editing. Common steps stay operation-only;
    scenarios accept operation, decision and result nodes, the entry must be
    an operation, decision nodes keep their single-line question/options and
    saved answers pointing at existing options, and every connection must
    keep the decision tree executable: same scenario, no cycles, one successor
    per node or per decision option, and no merging into a non-result node.

    Question and option completeness (non-blank, at least two, no duplicates)
    is a completion rule; editing may keep those states while the canvas marks
    them as structural errors.
    """
    issues: list[ProjectIssue] = []
    element_ids: set[str] = set()

    def claim_id(element_id: str, field_path: str) -> None:
        if element_id in element_ids:
            issues.append(ProjectIssue(field_path, "errors.inspectionWork.duplicateElementId"))
        else:
            element_ids.add(element_id)

    def check_width(field_path: str, node: InspectionCanvasNode) -> None:
        """Optional width: every node kind may carry one inside 200-480.

        Decision nodes used to be fixed-width and rejected a saved width; they
        now resize like operation, result and shared-step nodes
        (figure-group-display ticket 01).
        """
        if node.width is None:
            return
        if not NODE_WIDTH_MIN <= node.width <= NODE_WIDTH_MAX:
            issues.append(
                ProjectIssue(f"{field_path}.width", "errors.inspectionWork.nodeWidthOutOfRange")
            )

    for index, step in enumerate(common_steps):
        claim_id(step.node_id, f"common_steps.{index}.node_id")
        check_width(f"common_steps.{index}", step)
        if step.kind != "operation":
            issues.append(
                ProjectIssue(
                    f"common_steps.{index}.kind",
                    "errors.inspectionWork.invalidNodeKind",
                )
            )
        if step.result_type is not None:
            issues.append(
                ProjectIssue(
                    f"common_steps.{index}.result_type",
                    "errors.inspectionWork.resultTypeNotAllowed",
                )
            )
        if step.question:
            issues.append(
                ProjectIssue(
                    f"common_steps.{index}.question",
                    "errors.inspectionWork.questionOnlyOnDecision",
                )
            )
        if step.options:
            issues.append(
                ProjectIssue(
                    f"common_steps.{index}.options",
                    "errors.inspectionWork.optionsOnlyOnDecision",
                )
            )
    seen: set[str] = set()
    for index, scenario in enumerate(scenarios):
        claim_id(scenario.scenario_id, f"scenarios.{index}.scenario_id")
        key = scenario.name.casefold()
        if not scenario.excluded:
            if key and key in seen:
                issues.append(
                    ProjectIssue(
                        f"scenarios.{index}.name",
                        "errors.inspectionWork.duplicateScenarioName",
                    )
                )
            if key:
                seen.add(key)
        if scenario.nodes and scenario.nodes[0].kind != "operation":
            issues.append(
                ProjectIssue(
                    f"scenarios.{index}.nodes",
                    "errors.inspectionWork.entryMustBeOperation",
                )
            )
        seen_result_types: set[ResultType] = set()
        for position, node in enumerate(scenario.nodes):
            claim_id(node.node_id, f"scenarios.{index}.nodes.{position}.node_id")
            field = f"scenarios.{index}.nodes.{position}"
            check_width(field, node)
            if node.result_type is not None and node.kind != "result":
                issues.append(
                    ProjectIssue(
                        f"{field}.result_type",
                        "errors.inspectionWork.resultTypeNotAllowed",
                    )
                )
            if node.kind == "decision":
                for option_position, option in enumerate(node.options):
                    claim_id(option.option_id, f"{field}.options.{option_position}.option_id")
            else:
                if node.question:
                    issues.append(
                        ProjectIssue(
                            f"{field}.question",
                            "errors.inspectionWork.questionOnlyOnDecision",
                        )
                    )
                if node.options:
                    issues.append(
                        ProjectIssue(
                            f"{field}.options",
                            "errors.inspectionWork.optionsOnlyOnDecision",
                        )
                    )
            if node.kind == "result":
                if node.result_type is None:
                    issues.append(
                        ProjectIssue(
                            f"{field}.result_type",
                            "errors.inspectionWork.resultTypeRequired",
                        )
                    )
                elif node.result_type in seen_result_types:
                    issues.append(
                        ProjectIssue(
                            f"{field}.result_type",
                            "errors.inspectionWork.duplicateResultType",
                        )
                    )
                else:
                    seen_result_types.add(node.result_type)
        issues.extend(_validate_answers(index, scenario))
        issues.extend(_validate_connections(index, scenario, claim_id))
    return issues


def _validate_answers(scenario_index: int, scenario: InspectionScenario) -> list[ProjectIssue]:
    """Saved answers must name an existing option of a decision node."""
    issues: list[ProjectIssue] = []
    node_by_id = {node.node_id: node for node in scenario.nodes}
    for node_id, option_id in scenario.answers.items():
        field = f"scenarios.{scenario_index}.answers.{node_id}"
        node = node_by_id.get(node_id)
        if node is None or node.kind != "decision":
            issues.append(ProjectIssue(field, "errors.inspectionWork.answerNodeInvalid"))
        elif option_id not in {option.option_id for option in node.options}:
            issues.append(ProjectIssue(field, "errors.inspectionWork.answerOptionInvalid"))
    return issues


def _validate_connections(
    scenario_index: int,
    scenario: InspectionScenario,
    claim_id: Callable[[str, str], None],
) -> list[ProjectIssue]:
    """Legal in-scenario links: valid endpoints, one successor, no merge, no cycle."""
    issues: list[ProjectIssue] = []
    node_by_id = {node.node_id: node for node in scenario.nodes}
    outgoing: dict[tuple[str, str], list[tuple[int, InspectionConnection]]] = {}
    incoming: dict[str, list[tuple[int, InspectionConnection]]] = {}
    graph: dict[str, list[str]] = {}

    for position, connection in enumerate(scenario.connections):
        field = f"scenarios.{scenario_index}.connections.{position}"
        claim_id(connection.connection_id, f"{field}.connection_id")
        source = node_by_id.get(connection.source_node_id)
        target = node_by_id.get(connection.target_node_id)
        if source is None or target is None:
            endpoint_field = (
                f"{field}.source_node_id" if source is None else f"{field}.target_node_id"
            )
            issues.append(
                ProjectIssue(endpoint_field, "errors.inspectionWork.connectionEndpointInvalid")
            )
            continue
        if connection.source_node_id == connection.target_node_id:
            issues.append(
                ProjectIssue(f"{field}.target_node_id", "errors.inspectionWork.connectionSelf")
            )
            continue
        if source.kind == "result":
            issues.append(
                ProjectIssue(
                    f"{field}.source_node_id",
                    "errors.inspectionWork.connectionSourceInvalid",
                )
            )
            continue
        if source.kind == "decision":
            option_ids = {option.option_id for option in source.options}
            if connection.source_option_id is None:
                issues.append(
                    ProjectIssue(
                        f"{field}.source_option_id",
                        "errors.inspectionWork.sourceOptionRequired",
                    )
                )
            elif connection.source_option_id not in option_ids:
                issues.append(
                    ProjectIssue(
                        f"{field}.source_option_id",
                        "errors.inspectionWork.sourceOptionInvalid",
                    )
                )
        elif connection.source_option_id is not None:
            issues.append(
                ProjectIssue(
                    f"{field}.source_option_id",
                    "errors.inspectionWork.sourceOptionNotAllowed",
                )
            )
        outgoing.setdefault(
            (connection.source_node_id, connection.source_option_id or ""), []
        ).append((position, connection))
        incoming.setdefault(target.node_id, []).append((position, connection))
        graph.setdefault(source.node_id, []).append(target.node_id)

    for links in outgoing.values():
        if len(links) > 1:
            position = links[1][0]
            issues.append(
                ProjectIssue(
                    f"scenarios.{scenario_index}.connections.{position}.source_node_id",
                    "errors.inspectionWork.duplicateSuccessor",
                )
            )
    for node_id, links in incoming.items():
        node = node_by_id.get(node_id)
        if node is not None and node.kind in ("operation", "decision") and len(links) > 1:
            position = links[1][0]
            message_key = (
                "errors.inspectionWork.mergeIntoOperation"
                if node.kind == "operation"
                else "errors.inspectionWork.mergeIntoDecision"
            )
            issues.append(
                ProjectIssue(
                    f"scenarios.{scenario_index}.connections.{position}.target_node_id",
                    message_key,
                )
            )
    if _has_cycle(graph):
        issues.append(
            ProjectIssue(
                f"scenarios.{scenario_index}.connections",
                "errors.inspectionWork.connectionCycle",
            )
        )
    return issues


def _has_cycle(graph: dict[str, list[str]]) -> bool:
    visiting: set[str] = set()
    visited: set[str] = set()

    def visit(node_id: str) -> bool:
        if node_id in visiting:
            return True
        if node_id in visited:
            return False
        visiting.add(node_id)
        for successor in graph.get(node_id, []):
            if visit(successor):
                return True
        visiting.discard(node_id)
        visited.add(node_id)
        return False

    return any(visit(node_id) for node_id in graph)


def wire_new_node(
    scenario: InspectionScenario, request: InspectionScenarioNodeRequest
) -> InspectionScenario:
    """Insert the requested node after its source and repair the links.

    Operation nodes keep the chain by rewiring an existing successor through
    themselves. A decision node gets two blank options; inserting one only
    links source to decision and leaves the previous target unconnected for
    the inspector to place under an option.
    """
    source_position = next(
        (
            position
            for position, node in enumerate(scenario.nodes)
            if node.node_id == request.source_node_id
        ),
        None,
    )
    if source_position is None:
        raise InspectionWorkNotFoundError
    source = scenario.nodes[source_position]
    if source.kind == "result":
        raise InspectionWorkInvalidError(
            [ProjectIssue("source_node_id", "errors.inspectionWork.connectionSourceInvalid")]
        )
    if source.kind == "decision":
        option_ids = {option.option_id for option in source.options}
        if request.source_option_id is None:
            raise InspectionWorkInvalidError(
                [ProjectIssue("source_option_id", "errors.inspectionWork.sourceOptionRequired")]
            )
        if request.source_option_id not in option_ids:
            raise InspectionWorkInvalidError(
                [ProjectIssue("source_option_id", "errors.inspectionWork.sourceOptionInvalid")]
            )
    elif request.source_option_id is not None:
        raise InspectionWorkInvalidError(
            [ProjectIssue("source_option_id", "errors.inspectionWork.sourceOptionNotAllowed")]
        )
    successor = next(
        (
            connection
            for connection in scenario.connections
            if connection.source_node_id == source.node_id
            and connection.source_option_id == request.source_option_id
        ),
        None,
    )
    nodes = list(scenario.nodes)
    connections = list(scenario.connections)
    source_handle = request.source_handle
    target_handle = request.target_handle

    if request.kind == "result":
        result_type = request.result_type
        if result_type is None:
            raise InspectionWorkInvalidError(
                [ProjectIssue("result_type", "errors.inspectionWork.resultTypeRequired")]
            )
        if successor is not None:
            raise InspectionWorkInvalidError(
                [ProjectIssue("source_node_id", "errors.inspectionWork.resultHasSuccessor")]
            )
        existing = next(
            (node for node in nodes if node.kind == "result" and node.result_type == result_type),
            None,
        )
        if existing is None:
            new_node = InspectionCanvasNode(
                node_id=uuid.uuid4().hex, kind="result", result_type=result_type
            )
            nodes.append(new_node)
            target_id = new_node.node_id
        else:
            target_id = existing.node_id
    elif request.kind == "decision":
        new_node = InspectionCanvasNode(
            node_id=uuid.uuid4().hex,
            kind="decision",
            options=[
                InspectionDecisionOption(option_id=uuid.uuid4().hex, text=""),
                InspectionDecisionOption(option_id=uuid.uuid4().hex, text=""),
            ],
        )
        nodes.insert(source_position + 1, new_node)
        target_id = new_node.node_id
        if successor is not None:
            # The old target keeps its data but waits for the inspector to
            # reconnect it under one of the new decision options.
            connections = [
                connection
                for connection in connections
                if connection.connection_id != successor.connection_id
            ]
    else:
        new_node = InspectionCanvasNode(node_id=uuid.uuid4().hex, kind="operation")
        nodes.insert(source_position + 1, new_node)
        target_id = new_node.node_id
        if successor is not None:
            connections = [
                connection.model_copy(
                    update={"source_node_id": new_node.node_id, "source_option_id": None}
                )
                if connection.connection_id == successor.connection_id
                else connection
                for connection in connections
            ]

    connections.append(
        InspectionConnection(
            connection_id=uuid.uuid4().hex,
            source_node_id=source.node_id,
            target_node_id=target_id,
            source_handle=source_handle,
            target_handle=target_handle,
            source_option_id=request.source_option_id,
        )
    )
    return scenario.model_copy(update={"nodes": nodes, "connections": connections})


def remove_scenario_node(scenario: InspectionScenario, node_id: str) -> InspectionScenario:
    """Remove one node with its links; a unique predecessor/successor pair is joined again.

    Deleting any node implicitly drops every incoming and outgoing connection
    and the node's saved decision answer. A result node never gets rewired
    because it has no successors; the branch that pointed at it simply ends.
    """
    position = next(
        (index for index, node in enumerate(scenario.nodes) if node.node_id == node_id),
        None,
    )
    if position is None:
        raise InspectionWorkNotFoundError
    if position == 0:
        raise InspectionWorkInvalidError(
            [ProjectIssue("node_id", "errors.inspectionWork.entryNotDeletable")]
        )
    node = scenario.nodes[position]
    incoming = [
        connection for connection in scenario.connections if connection.target_node_id == node_id
    ]
    outgoing = [
        connection for connection in scenario.connections if connection.source_node_id == node_id
    ]
    remaining = [
        connection
        for connection in scenario.connections
        if connection.source_node_id != node_id and connection.target_node_id != node_id
    ]
    # Only a plain operation in a linear chain is guessed back together; a
    # decision node never rewires, because its option branches are ambiguous.
    if node.kind == "operation" and len(incoming) == 1 and len(outgoing) == 1:
        predecessor = incoming[0].source_node_id
        successor = outgoing[0].target_node_id
        if predecessor != successor:
            remaining.append(
                InspectionConnection(
                    connection_id=uuid.uuid4().hex,
                    source_node_id=predecessor,
                    target_node_id=successor,
                    source_handle=incoming[0].source_handle,
                    target_handle=outgoing[0].target_handle,
                    source_option_id=incoming[0].source_option_id,
                )
            )
    nodes = [entry for entry in scenario.nodes if entry.node_id != node_id]
    answers = {
        chosen_node: option_id
        for chosen_node, option_id in scenario.answers.items()
        if chosen_node != node_id
    }
    return scenario.model_copy(
        update={"nodes": nodes, "connections": remaining, "answers": answers}
    )


def apply_connection_change(
    scenario: InspectionScenario, request: InspectionScenarioConnectionRequest
) -> InspectionScenario:
    """Append a new connection or replace the addressed one, keeping its id."""
    connections = list(scenario.connections)
    if request.connection_id is None:
        connections.append(
            InspectionConnection(
                connection_id=uuid.uuid4().hex,
                source_node_id=request.source_node_id,
                target_node_id=request.target_node_id,
                source_option_id=request.source_option_id,
                source_handle=request.source_handle,
                target_handle=request.target_handle,
            )
        )
    else:
        position = next(
            (
                index
                for index, connection in enumerate(connections)
                if connection.connection_id == request.connection_id
            ),
            None,
        )
        if position is None:
            raise InspectionWorkNotFoundError
        connections[position] = connections[position].model_copy(
            update={
                "source_node_id": request.source_node_id,
                "target_node_id": request.target_node_id,
                "source_option_id": request.source_option_id,
                "source_handle": request.source_handle,
                "target_handle": request.target_handle,
            }
        )
    return scenario.model_copy(update={"connections": connections})


def drop_connection(scenario: InspectionScenario, connection_id: str) -> InspectionScenario:
    connections = [
        connection
        for connection in scenario.connections
        if connection.connection_id != connection_id
    ]
    if len(connections) == len(scenario.connections):
        raise InspectionWorkNotFoundError
    return scenario.model_copy(update={"connections": connections})


def normalize_scenario_fields(
    scenario_index: int, scenario: InspectionScenario
) -> tuple[dict[str, InspectionFieldDefinition], dict[str, str], list[ProjectIssue]]:
    """Single-line names unique per scenario; values trimmed, orphans dropped."""
    issues: list[ProjectIssue] = []
    normalized: dict[str, InspectionFieldDefinition] = {}
    seen: set[str] = set()
    for position, (field_id, definition) in enumerate(scenario.fields.items()):
        name = normalize_single_line(definition.name)
        field_path = f"scenarios.{scenario_index}.fields.{position}.name"
        if not name:
            issues.append(ProjectIssue(field_path, "errors.inspectionWork.fieldNameRequired"))
        elif len(name) > MAX_FIELD_NAME_LENGTH:
            issues.append(ProjectIssue(field_path, "errors.inspectionWork.fieldNameTooLong"))
        elif name.casefold() in seen:
            issues.append(ProjectIssue(field_path, "errors.inspectionWork.duplicateFieldName"))
        seen.add(name.casefold())
        normalized[field_id] = definition.model_copy(update={"name": name})
    field_values = {
        field_id: normalize_single_line(value)
        for field_id, value in scenario.field_values.items()
        if field_id in normalized
    }
    return normalized, field_values, issues


def validate_field_references(
    common_fields: dict[str, InspectionFieldDefinition],
    common_steps: list[InspectionCanvasNode],
    scenarios: list[InspectionScenario],
) -> list[ProjectIssue]:
    """Every structured token must resolve inside its scope of the test item.

    Shared steps may reference only test-item common fields; a scenario node may
    reference a common field or a field of its own scenario. Manually braced
    text carries no token and is never checked.
    """
    issues: list[ProjectIssue] = []
    seen: set[str] = set()

    def claim(field_path: str) -> None:
        if field_path not in seen:
            seen.add(field_path)
            issues.append(ProjectIssue(field_path, "errors.inspectionWork.fieldReferenceUnknown"))

    for index, step in enumerate(common_steps):
        for field_id in field_ids_in(step.text):
            if field_id not in common_fields:
                claim(f"common_steps.{index}.text")
    for scenario_index, scenario in enumerate(scenarios):
        allowed = set(common_fields) | set(scenario.fields)
        for node_index, node in enumerate(scenario.nodes):
            for field_id in field_ids_in(node.text):
                if field_id not in allowed:
                    claim(f"scenarios.{scenario_index}.nodes.{node_index}.text")
    return issues


def validate_figure_groups(
    common_steps: list[InspectionCanvasNode],
    scenarios: list[InspectionScenario],
    photo_material_ids: set[str],
) -> list[ProjectIssue]:
    """Figure group structure rules: operation nodes only, unique ids, live links.

    Group ids and usage ids are unique across the whole work so a figure
    reference and a material's usage list always address exactly one target.
    Every usage must point at a photo that exists in this work's own photo
    area; a usage of another target or a vanished record is rejected instead
    of stored as a dangling link.
    """
    issues: list[ProjectIssue] = []
    seen_groups: set[str] = set()
    seen_usages: set[str] = set()

    def check_node(field_base: str, node: InspectionCanvasNode) -> None:
        if node.figure_groups and node.kind != "operation":
            issues.append(
                ProjectIssue(
                    f"{field_base}.figure_groups",
                    "errors.inspectionWork.figureGroupsOnlyOnOperation",
                )
            )
            return
        for group_index, group in enumerate(node.figure_groups):
            group_field = f"{field_base}.figure_groups.{group_index}"
            if group.group_id in seen_groups:
                issues.append(
                    ProjectIssue(
                        f"{group_field}.group_id",
                        "errors.inspectionWork.duplicateFigureGroupId",
                    )
                )
            else:
                seen_groups.add(group.group_id)
            for usage_index, usage in enumerate(group.usages):
                usage_field = f"{group_field}.usages.{usage_index}"
                if usage.usage_id in seen_usages:
                    issues.append(
                        ProjectIssue(
                            f"{usage_field}.usage_id",
                            "errors.inspectionWork.duplicateFigureUsageId",
                        )
                    )
                else:
                    seen_usages.add(usage.usage_id)
                if usage.material_id not in photo_material_ids:
                    issues.append(
                        ProjectIssue(
                            f"{usage_field}.material_id",
                            "errors.inspectionWork.figureUsageMaterialUnknown",
                        )
                    )
                if usage.edit is not None:
                    issues.extend(validate_image_edit(usage.edit, f"{usage_field}.edit"))

    for index, step in enumerate(common_steps):
        check_node(f"common_steps.{index}", step)
    for scenario_index, scenario in enumerate(scenarios):
        for node_index, node in enumerate(scenario.nodes):
            check_node(f"scenarios.{scenario_index}.nodes.{node_index}", node)
    return issues


def validate_figure_references(
    common_steps: list[InspectionCanvasNode],
    scenarios: list[InspectionScenario],
) -> list[ProjectIssue]:
    """Every figure token must target a group stored inside this same work.

    References never cross UAV, GCS or joint works: a token naming a group of
    another work simply does not resolve here. Only operation text may carry
    a figure reference; one issue is reported per text location.
    """
    issues: list[ProjectIssue] = []
    seen: set[str] = set()

    def claim(field_path: str, message_key: str) -> None:
        if field_path not in seen:
            seen.add(field_path)
            issues.append(ProjectIssue(field_path, message_key))

    group_ids: set[str] = set()
    for step in common_steps:
        group_ids.update(group.group_id for group in step.figure_groups)
    for scenario in scenarios:
        for node in scenario.nodes:
            group_ids.update(group.group_id for group in node.figure_groups)

    for index, step in enumerate(common_steps):
        referenced = figure_ids_in(step.text)
        if any(group_id not in group_ids for group_id in referenced):
            claim(
                f"common_steps.{index}.text",
                "errors.inspectionWork.figureReferenceUnknown",
            )
    for scenario_index, scenario in enumerate(scenarios):
        for node_index, node in enumerate(scenario.nodes):
            referenced = figure_ids_in(node.text)
            if not referenced:
                continue
            field_path = f"scenarios.{scenario_index}.nodes.{node_index}.text"
            if node.kind != "operation":
                claim(field_path, "errors.inspectionWork.figureReferenceNotAllowed")
                continue
            for group_id in referenced:
                if group_id not in group_ids:
                    claim(field_path, "errors.inspectionWork.figureReferenceUnknown")
                    break
    return issues


def figure_reference_locations(
    work: InspectionWorkData,
    group_ids: set[str],
    skip_scenario_id: str | None = None,
    skip_node_id: str | None = None,
) -> list[str]:
    """Readable locations of every surviving text that references a group.

    `skip_scenario_id` and `skip_node_id` exclude content that disappears
    together with the deletion itself, so only references that would be
    stranded afterwards are reported.
    """
    locations: list[str] = []
    if not group_ids:
        return locations
    kind_label = {"operation": "操作節點", "decision": "判斷節點", "result": "結果節點"}
    for index, step in enumerate(work.common_steps):
        if group_ids & set(figure_ids_in(step.text)):
            locations.append(f"共用步驟 {index + 1}")
    for scenario in work.scenarios:
        if scenario.scenario_id == skip_scenario_id:
            continue
        for index, node in enumerate(scenario.nodes):
            if node.node_id == skip_node_id:
                continue
            if group_ids & set(figure_ids_in(node.text)):
                name = scenario.name or scenario.scenario_id
                locations.append(f"{name} / {kind_label[node.kind]} {index + 1}")
    return locations


def usage_locations(work: InspectionWorkData, usage_ids: list[str]) -> list[str]:
    """One readable location per usage id; an unlocatable id stays as itself."""
    wanted = set(usage_ids)
    found: dict[str, str] = {}
    for index, step in enumerate(work.common_steps):
        for group_index, group in enumerate(step.figure_groups):
            for usage in group.usages:
                if usage.usage_id in wanted:
                    found[usage.usage_id] = f"共用步驟 {index + 1} / 圖組 {group_index + 1}"
    for scenario in work.scenarios:
        for index, node in enumerate(scenario.nodes):
            for group_index, group in enumerate(node.figure_groups):
                for usage in group.usages:
                    if usage.usage_id in wanted:
                        name = scenario.name or scenario.scenario_id
                        found[usage.usage_id] = (
                            f"{name} / 操作節點 {index + 1} / 圖組 {group_index + 1}"
                        )
    return [found.get(usage_id, usage_id) for usage_id in usage_ids]


def figure_completion_issues(work: InspectionWorkData) -> list[ProjectIssue]:
    """Completion gaps of figure data: captions and unresolved references.

    Only content that participates in the report is checked: shared steps
    plus the effective path of every participating scenario. An empty group
    on its own is never a gap, a non-empty group without a shared caption is
    a completion gap, and a token resolves only when its group receives a
    live figure number from `figure_numbers` — a group inside an excluded
    scenario or off the effective path never gets one, so a reference aimed
    at it would dangle in the finished report and must block completion
    (spec 116/117). Ticket 22 folds these issues into the completion
    command's full problem list.
    """
    issues: list[ProjectIssue] = []
    numbered = set(figure_number_order(work))

    def check_node(field_base: str, node: InspectionCanvasNode, text_path: str) -> None:
        if node.kind == "operation":
            for group_index, group in enumerate(node.figure_groups):
                if group.usages and not group.caption.strip():
                    issues.append(
                        ProjectIssue(
                            f"{field_base}.figure_groups.{group_index}.caption",
                            "errors.inspectionWork.figureCaptionRequired",
                        )
                    )
        for group_id in figure_ids_in(node.text):
            if group_id not in numbered:
                issues.append(
                    ProjectIssue(text_path, "errors.inspectionWork.figureReferenceUnresolved")
                )
                break

    for index, step in enumerate(work.common_steps):
        check_node(f"common_steps.{index}", step, f"common_steps.{index}.text")
    for scenario_index, scenario in enumerate(work.scenarios):
        if scenario.excluded:
            continue
        active = set(effective_operation_ids(scenario))
        for node_index, node in enumerate(scenario.nodes):
            if node.node_id not in active:
                continue
            check_node(
                f"scenarios.{scenario_index}.nodes.{node_index}",
                node,
                f"scenarios.{scenario_index}.nodes.{node_index}.text",
            )
    return issues


def field_reference_locations(
    work: InspectionWorkData, field_id: str
) -> list[InspectionFieldReference]:
    """Every token for the field inside one work, in reading order."""
    references: list[InspectionFieldReference] = []
    for index, step in enumerate(work.common_steps):
        if field_id in field_ids_in(step.text):
            references.append(
                InspectionFieldReference(
                    work_target=work.target,
                    node_id=step.node_id,
                    node_kind="common_step",
                    node_index=index,
                )
            )
    for scenario in work.scenarios:
        for index, node in enumerate(scenario.nodes):
            if node.kind == "decision":
                continue
            if field_id in field_ids_in(node.text):
                references.append(
                    InspectionFieldReference(
                        work_target=work.target,
                        scenario_id=scenario.scenario_id,
                        scenario_name=scenario.name,
                        node_id=node.node_id,
                        node_kind=node.kind,
                        node_index=index,
                    )
                )
    return references


def field_reference_location(reference: InspectionFieldReference) -> str:
    """Location text used by the delete-while-referenced error."""
    if reference.node_kind == "common_step":
        return f"{reference.work_target} / 共用步驟 {reference.node_index + 1}"
    kind = "操作節點" if reference.node_kind == "operation" else "結果節點"
    scenario = reference.scenario_name or reference.scenario_id or ""
    return f"{reference.work_target} / {scenario} / {kind} {reference.node_index + 1}"


def scenario_of(work: InspectionWorkData, scenario_id: str) -> InspectionScenario:
    """The addressed scenario of this work, or nothing."""
    for scenario in work.scenarios:
        if scenario.scenario_id == scenario_id:
            return scenario
    raise InspectionWorkNotFoundError


def figure_node_of(
    work: InspectionWorkData, scenario_id: str | None, node_id: str
) -> InspectionCanvasNode:
    """The addressed node: a shared step when no scenario is named."""
    if scenario_id is None:
        for step in work.common_steps:
            if step.node_id == node_id:
                return step
        raise InspectionWorkNotFoundError
    scenario = scenario_of(work, scenario_id)
    for node in scenario.nodes:
        if node.node_id == node_id:
            return node
    raise InspectionWorkNotFoundError


def replace_figure_node(
    work: InspectionWorkData,
    scenario_id: str | None,
    node_id: str,
    updated: InspectionCanvasNode,
) -> InspectionWorkData:
    """Swap one node in place, keeping saved order everywhere else."""
    if scenario_id is None:
        return work.model_copy(
            update={
                "common_steps": [
                    step if step.node_id != node_id else updated for step in work.common_steps
                ]
            }
        )
    return work.model_copy(
        update={
            "scenarios": [
                scenario.model_copy(
                    update={
                        "nodes": [
                            node if node.node_id != node_id else updated for node in scenario.nodes
                        ]
                    }
                )
                if scenario.scenario_id == scenario_id
                else scenario
                for scenario in work.scenarios
            ]
        }
    )


def with_scenario(work: InspectionWorkData, scenario: InspectionScenario) -> InspectionWorkData:
    """Replace one scenario in place, keeping the saved order."""
    return work.model_copy(
        update={
            "scenarios": [
                scenario if entry.scenario_id == scenario.scenario_id else entry
                for entry in work.scenarios
            ]
        }
    )


def require_editable(work: InspectionWorkData) -> None:
    """Block scenario lifecycle changes while the work is completed (ticket 10)."""
    if work.status == "completed":
        raise InspectionWorkCompletedError


def require_decision_node(scenario: InspectionScenario, node_id: str) -> InspectionCanvasNode:
    node = next(
        (entry for entry in scenario.nodes if entry.node_id == node_id),
        None,
    )
    if node is None:
        raise InspectionWorkNotFoundError
    if node.kind != "decision":
        raise InspectionWorkInvalidError(
            [ProjectIssue("node_id", "errors.inspectionWork.nodeMustBeDecision")]
        )
    return node


def replace_node(scenario: InspectionScenario, node: InspectionCanvasNode) -> InspectionScenario:
    return scenario.model_copy(
        update={
            "nodes": [entry if entry.node_id != node.node_id else node for entry in scenario.nodes]
        }
    )


def validate_field_name(name: str, existing: dict[str, InspectionFieldDefinition]) -> None:
    """Single-line, non-empty, at most 100 chars, unique ignoring case in scope."""
    if not name:
        raise InspectionWorkInvalidError(
            [ProjectIssue("name", "errors.inspectionWork.fieldNameRequired")]
        )
    if len(name) > MAX_FIELD_NAME_LENGTH:
        raise InspectionWorkInvalidError(
            [ProjectIssue("name", "errors.inspectionWork.fieldNameTooLong")]
        )
    folded = name.casefold()
    if any(definition.name.casefold() == folded for definition in existing.values()):
        raise InspectionWorkInvalidError(
            [ProjectIssue("name", "errors.inspectionWork.duplicateFieldName")]
        )


def append_decision_option(scenario: InspectionScenario, node_id: str) -> InspectionScenario:
    node = require_decision_node(scenario, node_id)
    updated = node.model_copy(
        update={
            "options": [
                *node.options,
                InspectionDecisionOption(option_id=uuid.uuid4().hex, text=""),
            ]
        }
    )
    return replace_node(scenario, updated)


def drop_decision_option(
    scenario: InspectionScenario, node_id: str, option_id: str
) -> InspectionScenario:
    """Remove one option with its branch link, never the downstream node.

    The saved answer that chose this option is cleared too, so the scenario
    returns to 待選擇 from this decision node instead of keeping a stale path.
    """
    node = require_decision_node(scenario, node_id)
    if option_id not in {option.option_id for option in node.options}:
        raise InspectionWorkNotFoundError
    updated = node.model_copy(
        update={"options": [option for option in node.options if option.option_id != option_id]}
    )
    connections = [
        connection
        for connection in scenario.connections
        if not (connection.source_node_id == node_id and connection.source_option_id == option_id)
    ]
    answers = dict(scenario.answers)
    if answers.get(node_id) == option_id:
        del answers[node_id]
    return replace_node(scenario, updated).model_copy(
        update={"connections": connections, "answers": answers}
    )


def record_answer(scenario: InspectionScenario, node_id: str, option_id: str) -> InspectionScenario:
    node = next(
        (entry for entry in scenario.nodes if entry.node_id == node_id),
        None,
    )
    if node is None:
        raise InspectionWorkNotFoundError
    if node.kind != "decision":
        raise InspectionWorkInvalidError(
            [ProjectIssue("option_id", "errors.inspectionWork.answerNodeInvalid")]
        )
    if option_id not in {option.option_id for option in node.options}:
        raise InspectionWorkInvalidError(
            [ProjectIssue("option_id", "errors.inspectionWork.answerOptionInvalid")]
        )
    return scenario.model_copy(update={"answers": {**scenario.answers, node_id: option_id}})


def active_targets(item: TestItem, mode: InspectionMode | None) -> list[WorkTarget]:
    """Works that participate in the current inspection for this test item."""
    if len(item.targets) == 1:
        return [item.targets[0]]
    enabled: InspectionMode = mode or "separate"
    if enabled == "joint":
        return ["UAV_GCS"]
    return ["UAV", "GCS"]


def legal_work_targets(item: TestItem) -> list[WorkTarget]:
    """Every target a work may legally exist for, independent of the enabled mode."""
    if len(item.targets) == 1:
        return [item.targets[0]]
    return ["UAV", "GCS", "UAV_GCS"]


def effective_operation_ids(scenario: InspectionScenario) -> list[str]:
    """Operation nodes on the scenario's effective path, in walk order.

    The walk starts at the entry node and follows the saved single-choice
    answers; it stops at the first unanswered decision, at a result node or
    at a broken chain, so pending and inactive branches never contribute.
    """
    by_id = {node.node_id: node for node in scenario.nodes}
    outgoing: dict[str, list[InspectionConnection]] = {}
    for connection in scenario.connections:
        outgoing.setdefault(connection.source_node_id, []).append(connection)
    order: list[str] = []
    if not scenario.nodes:
        return order
    visited: set[str] = set()
    current_id = scenario.nodes[0].node_id
    while current_id not in visited:
        visited.add(current_id)
        node = by_id.get(current_id)
        if node is None:
            break
        if node.kind == "operation":
            order.append(current_id)
            links = outgoing.get(current_id, [])
            if not links:
                break
            current_id = links[0].target_node_id
            continue
        if node.kind == "result":
            break
        answer = scenario.answers.get(node.node_id)
        if answer is None:
            break
        chosen = next(
            (link for link in outgoing.get(current_id, []) if link.source_option_id == answer),
            None,
        )
        if chosen is None:
            break
        current_id = chosen.target_node_id
    return order


def figure_number_order(work: InspectionWorkData) -> list[str]:
    """Ordered group ids of every numbered figure group (ticket 17).

    Shared steps come first, then each participating scenario in stored
    order along its effective path; only non-empty groups receive a number,
    so an empty group never takes a slot and reordering renumbers live.
    """
    order: list[str] = []

    def visit(node: InspectionCanvasNode) -> None:
        if node.kind != "operation":
            return
        for group in node.figure_groups:
            if group.usages:
                order.append(group.group_id)

    for step in work.common_steps:
        visit(step)
    for scenario in work.scenarios:
        if scenario.excluded:
            continue
        by_id = {node.node_id: node for node in scenario.nodes}
        for node_id in effective_operation_ids(scenario):
            node = by_id.get(node_id)
            if node is not None:
                visit(node)
    return order


def figure_numbers(work: InspectionWorkData, test_item_id: str) -> dict[str, str]:
    """Live figure number projection: group id -> `{test item id}-{n}` (ticket 02).

    The ordering is `figure_number_order`, shared with the frontend projection,
    so both ends read e.g. `6.2.1-1`.
    """
    return {
        group_id: f"{test_item_id}-{index}"
        for index, group_id in enumerate(figure_number_order(work), start=1)
    }


def work_figure_usages(work: InspectionWorkData) -> list[InspectionFigureUsage]:
    """Every usage position stored anywhere inside one work, in reading order."""
    usages: list[InspectionFigureUsage] = []
    for step in work.common_steps:
        for group in step.figure_groups:
            usages.extend(group.usages)
    for scenario in work.scenarios:
        for node in scenario.nodes:
            for group in node.figure_groups:
                usages.extend(group.usages)
    return usages


def scenario_content_strings(scenario: InspectionScenario) -> set[str]:
    """Every string stored inside one scenario's content, dict keys included.

    Image positions keep their material usage id inside the scenario data, so
    intersecting a material's usage list with this set finds exactly the
    references owned by this scenario and nothing else.
    """
    found: set[str] = set()

    def walk(value: object) -> None:
        if isinstance(value, str):
            found.add(value)
        elif isinstance(value, dict):
            for key, item in cast(dict[object, object], value).items():
                found.add(str(key))
                walk(item)
        elif isinstance(value, list):
            for item in cast(list[object], value):
                walk(item)

    walk(scenario.model_dump(mode="json"))
    return found


def build_scenario_impact(
    document: ProjectDocument,
    test_item_id: str,
    target: WorkTarget,
    scenario: InspectionScenario,
) -> ScenarioDeleteImpact:
    """Count everything a permanent deletion would destroy (ticket 10)."""
    content = scenario_content_strings(scenario)
    materials = document.inspection_work.materials.get(test_item_id, {}).get(target)
    usages: list[ScenarioMaterialUsage] = []
    if materials is not None:
        for bucket in (materials.photos, materials.files):
            for record in sorted(bucket.values(), key=lambda entry: entry.serial):
                matched = [usage for usage in record.usage_ids if usage in content]
                if matched:
                    usages.append(
                        ScenarioMaterialUsage(
                            material_id=record.material_id,
                            display_name=record.display_name,
                            usage_count=len(matched),
                        )
                    )
    # Field values and decision answers keep their counts for their own
    # tickets; deletion always removes the whole scenario regardless.
    field_value_count = 0
    answer_count = 0
    figure_group_count = sum(len(node.figure_groups) for node in scenario.nodes)
    return ScenarioDeleteImpact(
        scenario_id=scenario.scenario_id,
        name=scenario.name,
        node_count=len(scenario.nodes),
        connection_count=len(scenario.connections),
        field_value_count=field_value_count,
        answer_count=answer_count,
        result_count=sum(1 for node in scenario.nodes if node.kind == "result"),
        figure_group_count=figure_group_count,
        material_usages=usages,
        empty=not scenario.nodes and not scenario.connections and not usages,
    )


COPY_PAIRS: frozenset[tuple[WorkTarget, WorkTarget]] = frozenset(
    {
        ("UAV_GCS", "UAV"),
        ("UAV_GCS", "GCS"),
        ("UAV", "UAV_GCS"),
        ("GCS", "UAV_GCS"),
    }
)


def legal_copy_pair(source: WorkTarget, destination: WorkTarget) -> bool:
    """Joint to one split target, or one split target to joint: never a merge.

    The two split works are never a source for each other, so the command can
    only run in an explicitly named direction and never guesses or combines.
    """
    return (source, destination) in COPY_PAIRS


def work_has_content(work: InspectionWorkData) -> bool:
    """Anything beyond a freshly prepared blank work needs an overwrite.

    Structure, a note, a period override, tool confirmation, field values and
    judgment inputs all mean the inspector has already worked here, so a plain
    copy must not silently replace them.
    """
    return bool(
        work.status != "not_started"
        or work.note
        or has_period_values(work.period)
        or work.common_steps
        or work.scenarios
        or work.tools_state != "unconfirmed"
        or work.tool_ids
        or any(work.common_field_values.values())
        or work.condition_values
        or work.not_applicable
    )


def copy_work_structure(
    source: InspectionWorkData, destination: InspectionWorkData
) -> InspectionWorkData:
    """Rebuild the source flow inside the destination with fresh instance ids.

    Only re-executable structure crosses over: shared steps, scenario names
    and order, nodes, options, connections, their texts, empty report figure
    group positions and the field definitions plus structured references those
    texts use. Test-item common field definitions stay shared, so their tokens
    keep their id while every scenario field definition is minted anew.
    Execution data never crosses: answers, effective paths, field values,
    material usages, tool choices, judgment inputs and the completion state
    are dropped, leaving the destination back at 未開始 with its own note and
    period intact.
    """
    figure_map = {
        group.group_id: uuid.uuid4().hex
        for node in [
            *source.common_steps,
            *(node for scenario in source.scenarios for node in scenario.nodes),
        ]
        for group in node.figure_groups
    }
    scenario_field_maps = {
        scenario.scenario_id: {field_id: uuid.uuid4().hex for field_id in scenario.fields}
        for scenario in source.scenarios
    }

    def copied_node(node: InspectionCanvasNode, field_map: dict[str, str]) -> InspectionCanvasNode:
        return node.model_copy(
            update={
                "node_id": uuid.uuid4().hex,
                "text": remap_tokens(node.text, field_map, figure_map),
                "options": [
                    option.model_copy(update={"option_id": uuid.uuid4().hex})
                    for option in node.options
                ],
                "figure_groups": [
                    group.model_copy(
                        update={
                            "group_id": figure_map[group.group_id],
                            # Evidence never crosses works: the position stays,
                            # the photo link does not.
                            "usages": [],
                        }
                    )
                    for group in node.figure_groups
                ],
            }
        )

    def copied_scenario(scenario: InspectionScenario) -> InspectionScenario:
        field_map = scenario_field_maps[scenario.scenario_id]
        node_ids: dict[str, str] = {}
        option_ids: dict[str, str] = {}
        nodes: list[InspectionCanvasNode] = []
        for node in scenario.nodes:
            copied = copied_node(node, field_map)
            node_ids[node.node_id] = copied.node_id
            for original, minted in zip(node.options, copied.options, strict=True):
                option_ids[original.option_id] = minted.option_id
            nodes.append(copied)
        return InspectionScenario(
            scenario_id=uuid.uuid4().hex,
            name=scenario.name,
            fields={
                field_map[field_id]: InspectionFieldDefinition(
                    field_id=field_map[field_id], name=definition.name
                )
                for field_id, definition in scenario.fields.items()
            },
            field_values={},
            excluded=scenario.excluded,
            nodes=nodes,
            connections=[
                connection.model_copy(
                    update={
                        "connection_id": uuid.uuid4().hex,
                        "source_node_id": node_ids[connection.source_node_id],
                        "target_node_id": node_ids[connection.target_node_id],
                        "source_option_id": (
                            None
                            if connection.source_option_id is None
                            else option_ids[connection.source_option_id]
                        ),
                    }
                )
                for connection in scenario.connections
            ],
            answers={},
        )

    return destination.model_copy(
        update={
            "common_steps": [copied_node(step, {}) for step in source.common_steps],
            "scenarios": [copied_scenario(scenario) for scenario in source.scenarios],
            "status": "not_started",
            "revision": destination.revision + 1,
            "tools_state": "unconfirmed",
            "tool_ids": [],
            "common_field_values": {},
            "condition_values": {},
            "not_applicable": False,
        }
    )


def build_progress(
    document: ProjectDocument, standard: StandardDocument
) -> InspectionProgressOverview:
    """Overview counts recomputed from the current scope and raw statuses.

    Only currently active works enter a target count: disabled works,
    out-of-scope chapters and non-applicable targets never touch a
    numerator or a denominator. Chapters are measured per test item, so a
    joint work counts once there while it counts toward both targets.
    Statuses are the only truth: no percentage is read or stored.
    """
    scope = set(document.chapter_ids)
    target_totals: dict[str, dict[str, int]] = {
        "UAV": {"completed": 0, "total": 0, "in_progress": 0},
        "GCS": {"completed": 0, "total": 0, "in_progress": 0},
    }
    chapters: list[InspectionChapterProgress] = []
    for chapter in standard.chapters:
        if chapter.chapter_id not in scope:
            continue
        completed = 0
        in_progress = 0
        for item in chapter.test_items:
            entry = document.inspection_work.test_items.get(item.test_item_id)
            mode = entry.mode if entry is not None else None
            works = [
                entry.works[target]
                for target in active_targets(item, mode)
                if entry is not None and target in entry.works
            ]
            for work in works:
                contributed = ("UAV", "GCS") if work.target == "UAV_GCS" else (work.target,)
                for key in contributed:
                    counts = target_totals[key]
                    counts["total"] += 1
                    if work.status == "completed":
                        counts["completed"] += 1
                    elif work.status == "in_progress":
                        counts["in_progress"] += 1
            if works and all(work.status == "completed" for work in works):
                completed += 1
            elif any(work.status == "in_progress" for work in works):
                in_progress += 1
        chapters.append(
            InspectionChapterProgress(
                chapter_id=chapter.chapter_id,
                name=chapter.name,
                completed=completed,
                total=len(chapter.test_items),
                in_progress=in_progress,
            )
        )
    targets = [InspectionTargetProgress(target=key, **target_totals[key]) for key in ("UAV", "GCS")]
    return InspectionProgressOverview(targets=targets, chapters=chapters)


MaterialIndexEntry = tuple[Path, MaterialKind, str, str]
"""Physical path, kind, content type and original filename of one material."""

MaterialIndexKey = tuple[str, str, str]
"""Test item, target and material id."""


class InspectionWorkService:
    def __init__(
        self,
        standards: StandardsRepository,
        completion_guard: CompletionGuard | None = None,
    ) -> None:
        self._standards = standards
        # The upload registry owns unfinished jobs, so it injects the check
        # here instead of this module importing the upload subsystem.
        self._completion_guard: CompletionGuard = completion_guard or _no_blocking_uploads
        # Content requests repeat for every canvas preview. Resolving a
        # material id through project.json and the standard on each request is
        # pure overhead once the path is known, so the material list publishes
        # a path index here. It is keyed by the project.json signature: any
        # save that changes materials changes that signature, and a stale
        # entry is ignored.
        self._material_index: dict[
            Path, tuple[tuple[int, int], dict[MaterialIndexKey, MaterialIndexEntry]]
        ] = {}
        self._material_index_lock = threading.Lock()

    def workspace(self, raw_path: str) -> InspectionWorkspaceResponse:
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            return self._workspace_response(document, standard)

    def require_active_work(self, raw_path: str, test_item_id: str, target: WorkTarget) -> None:
        """Refuse a new upload destination that is not an active work now.

        The check shares the read path of the workspace: legal works are
        prepared first, so the destination keeps the same not-found and
        inactive semantics as every other inspection-work endpoint.
        """
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            self._locate(document, standard, test_item_id, target)

    def read_work(
        self, raw_path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionWorkResponse:
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            chapter_id, work = self._locate(document, standard, test_item_id, target)
            return self._work_response(document, chapter_id, test_item_id, work, standard)

    def flow_problems(
        self, raw_path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionFlowProblemsResponse:
        """Structured flow problem list of one saved work (ticket 08)."""
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            chapter_id, work = self._locate(document, standard, test_item_id, target)
            problems = collect_flow_problems(work.common_steps, work.scenarios)
            return InspectionFlowProblemsResponse(
                project_id=document.project_id,
                chapter_id=chapter_id,
                test_item_id=test_item_id,
                target=target,
                work_id=work.work_id,
                revision=work.revision,
                problems=problems,
                count=len(problems),
            )

    def complete_work(self, request: InspectionStatusCommandRequest) -> InspectionWorkResponse:
        """Validate the saved work and lock it as completed (ticket 22).

        Every rule runs again against stored data: the client's problem
        list and working result are never trusted. One failure reports the
        whole gap set, a success saves the formal judgment and the
        completion time and locks only this inspection target work.
        """
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            chapter_id, work = self._locate(
                document, standard, request.test_item_id, request.target
            )
            if request.expected_revision != work.revision:
                raise InspectionWorkRevisionConflictError(request.expected_revision, work.revision)
            if work.status == "completed":
                raise InspectionWorkCompletedError
            # The guard holds its gate from this check until the save below:
            # an upload created at the same moment either appears here or is
            # created after the completion has landed.
            with self._completion_guard(
                str(resolved), request.test_item_id, request.target
            ) as blocking:
                if blocking:
                    raise InspectionWorkUploadsPendingError(blocking)
                _, item = self._require_item(document, standard, request.test_item_id)
                entry = document.inspection_work.test_items[request.test_item_id]
                problems = collect_completion_problems(
                    item,
                    work,
                    entry.common_fields,
                    effective_period(work.period, document.inspection_period),
                    figure_completion_issues(work),
                )
                if problems:
                    raise InspectionWorkIncompleteError(problems)
                updated = work.model_copy(
                    update={
                        "status": "completed",
                        "formal_result": compute_working_result(
                            item.criteria,
                            item.criteria_logic,
                            work.condition_values,
                            work.not_applicable,
                        ),
                        "completed_at": datetime.now(TAIPEI).isoformat(),
                        "revision": work.revision + 1,
                    }
                )
                document = self._replace_work(
                    document, request.test_item_id, request.target, updated
                )
                self._persist(resolved, document)
                return self._work_response(
                    document, chapter_id, request.test_item_id, updated, standard
                )

    def reopen_work(self, request: InspectionStatusCommandRequest) -> InspectionWorkResponse:
        """Clear the completion lock and return the work to in progress (ticket 22).

        Reopening keeps every saved inspection byte: only the status and
        the completion metadata written by the completion command are
        cleared, so the work leaves the completed counts until it passes
        validation again.
        """
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            chapter_id, work = self._locate(
                document, standard, request.test_item_id, request.target
            )
            if request.expected_revision != work.revision:
                raise InspectionWorkRevisionConflictError(request.expected_revision, work.revision)
            if work.status != "completed":
                raise InspectionWorkNotCompletedError
            updated = work.model_copy(
                update={
                    "status": "in_progress",
                    "formal_result": None,
                    "completed_at": None,
                    "revision": work.revision + 1,
                }
            )
            document = self._replace_work(document, request.test_item_id, request.target, updated)
            self._persist(resolved, document)
            return self._work_response(
                document, chapter_id, request.test_item_id, updated, standard
            )

    def save_work(self, request: InspectionWorkSaveRequest) -> InspectionWorkResponse:
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            _, item = self._require_item(document, standard, request.test_item_id)
            chapter_id, work = self._locate(
                document, standard, request.test_item_id, request.target
            )

            note = normalize_single_line(request.note)
            if len(note) > MAX_NOTE_LENGTH:
                raise InspectionWorkInvalidError(
                    [ProjectIssue("note", "errors.inspectionWork.noteTooLong")]
                )
            period = work.period
            if "period" in request.model_fields_set:
                if request.period is None:
                    period = None
                else:
                    bounds, period_issues = validate_period(
                        request.period.start, request.period.end, "period"
                    )
                    if period_issues:
                        raise InspectionWorkInvalidError(period_issues)
                    # Both ends absent pins "no period" explicitly instead of
                    # inheriting whatever the project default says later.
                    period = (
                        InspectionPeriod(start=bounds.start, end=bounds.end)
                        if bounds is not None
                        else InspectionPeriod()
                    )
            period_changed = "period" in request.model_fields_set and period != work.period
            if period_changed and work.status == "completed":
                raise InspectionWorkPeriodLockedError

            tool_ids = list(dict.fromkeys(request.tool_ids))
            self._validate_tools(document, request.test_item_id, request.tools_state, tool_ids)
            condition_issues = validate_condition_values(item.criteria, request.condition_values)
            if condition_issues:
                raise InspectionWorkInvalidError(condition_issues)
            if request.expected_revision != work.revision:
                raise InspectionWorkRevisionConflictError(request.expected_revision, work.revision)

            entry = document.inspection_work.test_items[request.test_item_id]
            common_field_values: dict[str, str] | None = None
            if request.common_field_values is not None:
                # Values without a surviving definition are dropped instead of kept as debris.
                common_field_values = {
                    field_id: normalize_single_line(value)
                    for field_id, value in request.common_field_values.items()
                    if field_id in entry.common_fields
                }

            update: dict[str, Any] = {
                "note": note,
                "revision": work.revision + 1,
            }
            if common_field_values is not None:
                update["common_field_values"] = common_field_values
            structure_changed = False
            if request.common_steps is not None or request.scenarios is not None:
                common_steps = (
                    request.common_steps if request.common_steps is not None else work.common_steps
                )
                common_steps = [
                    step.model_copy(update={"text": normalize_node_text(step.text)})
                    for step in common_steps
                ]
                common_steps = normalize_figure_edits(common_steps)
                scenarios = request.scenarios if request.scenarios is not None else work.scenarios
                normalized_scenarios: list[InspectionScenario] = []
                field_issues: list[ProjectIssue] = []
                for scenario_index, scenario in enumerate(scenarios):
                    fields, field_values, issues = normalize_scenario_fields(
                        scenario_index, scenario
                    )
                    field_issues.extend(issues)
                    normalized_scenarios.append(
                        scenario.model_copy(
                            update={
                                "name": normalize_single_line(scenario.name),
                                "fields": fields,
                                "field_values": field_values,
                                "nodes": [
                                    node.model_copy(
                                        update={
                                            "text": normalize_node_text(node.text),
                                            "question": normalize_single_line(node.question),
                                            "options": [
                                                option.model_copy(
                                                    update={
                                                        "text": normalize_single_line(option.text)
                                                    }
                                                )
                                                for option in node.options
                                            ],
                                        }
                                    )
                                    for node in scenario.nodes
                                ],
                            }
                        )
                    )
                scenarios = [
                    scenario.model_copy(update={"nodes": normalize_figure_edits(scenario.nodes)})
                    for scenario in normalized_scenarios
                ]
                issues = validate_canvas(common_steps, scenarios)
                issues.extend(field_issues)
                issues.extend(
                    validate_field_references(entry.common_fields, common_steps, scenarios)
                )
                materials = self._target_materials(document, request.test_item_id, request.target)
                issues.extend(
                    validate_figure_groups(common_steps, scenarios, set(materials.photos))
                )
                issues.extend(validate_figure_references(common_steps, scenarios))
                if issues:
                    raise InspectionWorkInvalidError(issues)
                structure_changed = structure_signature(
                    common_steps, scenarios
                ) != structure_signature(work.common_steps, work.scenarios)
                update["common_steps"] = common_steps
                update["scenarios"] = scenarios
            update["tools_state"] = request.tools_state
            update["tool_ids"] = tool_ids
            update["period"] = period
            values_changed = (
                common_field_values is not None and common_field_values != work.common_field_values
            )
            update["condition_values"] = dict(request.condition_values)
            update["not_applicable"] = request.not_applicable
            if work.status == "completed" and (
                structure_changed
                or values_changed
                or request.tools_state != work.tools_state
                or tool_ids != list(work.tool_ids)
                or dict(request.condition_values) != work.condition_values
                or request.not_applicable != work.not_applicable
            ):
                # The note stays editable on a completed work; every other
                # field belongs to the completion lock until it is reopened.
                raise InspectionWorkCompletedError
            update["status"] = next_status(
                work.status,
                note,
                period=period,
                structure_changed=structure_changed or values_changed,
                tools_state=request.tools_state,
                judgment_content=bool(request.condition_values) or request.not_applicable,
            )
            updated = work.model_copy(update=update)
            document = self._replace_work(document, request.test_item_id, request.target, updated)
            self._persist(resolved, document)
            return self._work_response(
                document, chapter_id, request.test_item_id, updated, standard
            )

    def add_scenario(self, request: InspectionCanvasCommandRequest) -> InspectionWorkResponse:
        """Append one blank scenario frame to the addressed work (ticket 05)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            return work.model_copy(
                update={
                    "scenarios": [
                        *work.scenarios,
                        InspectionScenario(scenario_id=uuid.uuid4().hex, name="", nodes=[]),
                    ]
                }
            )

        return self._apply_structure_change(request, change)

    def add_common_step(self, request: InspectionCanvasCommandRequest) -> InspectionWorkResponse:
        """Append one linear operation node to the shared-step chain (ticket 05)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            return work.model_copy(
                update={
                    "common_steps": [
                        *work.common_steps,
                        InspectionCanvasNode(node_id=uuid.uuid4().hex, kind="operation"),
                    ]
                }
            )

        return self._apply_structure_change(request, change)

    def add_scenario_step(self, request: InspectionCanvasCommandRequest) -> InspectionWorkResponse:
        """Create the unique operation entry node of an empty scenario (ticket 05)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenario_id = request.scenario_id
            if scenario_id is None:
                raise InspectionWorkNotFoundError
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == scenario_id:
                    if scenario.nodes:
                        raise InspectionWorkInvalidError(
                            [
                                ProjectIssue(
                                    "scenario_id",
                                    "errors.inspectionWork.scenarioHasEntry",
                                )
                            ]
                        )
                    found = True
                    scenario = scenario.model_copy(
                        update={
                            "nodes": [
                                InspectionCanvasNode(
                                    node_id=uuid.uuid4().hex,
                                    kind="operation",
                                )
                            ]
                        }
                    )
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def add_scenario_node(self, request: InspectionScenarioNodeRequest) -> InspectionWorkResponse:
        """Create one operation or result node wired to its source (ticket 06).

        Without a successor the node is appended and connected. With a
        successor an operation node is inserted and the original connection is
        rewired through it; result nodes are never inserted, and an existing
        result type is reused instead of duplicated.
        """
        if request.kind == "result" and request.result_type is None:
            raise InspectionWorkInvalidError(
                [ProjectIssue("result_type", "errors.inspectionWork.resultTypeRequired")]
            )

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == request.scenario_id:
                    found = True
                    scenario = wire_new_node(scenario, request)
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def delete_scenario_node(
        self, request: InspectionScenarioNodeDeleteRequest
    ) -> InspectionWorkResponse:
        """Delete one scenario node; links and its answer always go first (ticket 06/15).

        Deleting a result node no longer requires it to be unreferenced: its
        incoming and outgoing connections are removed in the same structural
        change, so the frontend can restore node and links as one undo step.
        """

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == request.scenario_id:
                    found = True
                    node = next(
                        (entry for entry in scenario.nodes if entry.node_id == request.node_id),
                        None,
                    )
                    if node is not None:
                        group_ids = {group.group_id for group in node.figure_groups}
                        locations = figure_reference_locations(
                            work, group_ids, skip_node_id=request.node_id
                        )
                        if locations:
                            raise InspectionFigureGroupInUseError(locations)
                    scenario = remove_scenario_node(scenario, request.node_id)
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def save_scenario_connection(
        self, request: InspectionScenarioConnectionRequest
    ) -> InspectionWorkResponse:
        """Create one connection, or reconnect the addressed one in place (ticket 06)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == request.scenario_id:
                    found = True
                    scenario = apply_connection_change(scenario, request)
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def delete_scenario_connection(
        self, request: InspectionScenarioConnectionDeleteRequest
    ) -> InspectionWorkResponse:
        """Drop one connection while keeping both endpoint nodes (ticket 06)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == request.scenario_id:
                    found = True
                    scenario = drop_connection(scenario, request.connection_id)
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def exclude_scenario(self, request: InspectionScenarioCommandRequest) -> InspectionWorkResponse:
        """Move one scenario out of the current inspection, keeping every field (ticket 10)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            require_editable(work)
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == request.scenario_id:
                    found = True
                    if scenario.excluded:
                        raise InspectionWorkInvalidError(
                            [
                                ProjectIssue(
                                    "scenario_id",
                                    "errors.inspectionWork.scenarioAlreadyExcluded",
                                )
                            ]
                        )
                    scenario = scenario.model_copy(update={"excluded": True})
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def add_decision_option(
        self, request: InspectionScenarioOptionRequest
    ) -> InspectionWorkResponse:
        """Append one blank option with a backend-minted stable id (ticket 07)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == request.scenario_id:
                    found = True
                    scenario = append_decision_option(scenario, request.node_id)
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def restore_scenario(self, request: InspectionScenarioCommandRequest) -> InspectionWorkResponse:
        """Return one moved-out scenario to the current inspection (ticket 10).

        The scenario keeps its slot in the scenario array, so restoring brings
        back the original ordering semantics with every stored field intact.
        A name that now collides with another participating scenario blocks
        the restore until the conflict is resolved.
        """

        def change(work: InspectionWorkData) -> InspectionWorkData:
            require_editable(work)
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == request.scenario_id:
                    found = True
                    if not scenario.excluded:
                        raise InspectionWorkInvalidError(
                            [
                                ProjectIssue(
                                    "scenario_id",
                                    "errors.inspectionWork.scenarioNotExcluded",
                                )
                            ]
                        )
                    scenario = scenario.model_copy(update={"excluded": False})
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def delete_decision_option(
        self, request: InspectionScenarioOptionDeleteRequest
    ) -> InspectionWorkResponse:
        """Drop one option, its branch link and a matching answer (ticket 07).

        Downstream nodes keep their data; the scenario falls back to 待選擇 at
        this decision when the deleted option held the saved answer.
        """

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == request.scenario_id:
                    found = True
                    scenario = drop_decision_option(scenario, request.node_id, request.option_id)
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def reorder_scenarios(self, request: InspectionScenarioOrderRequest) -> InspectionWorkResponse:
        """Apply an order change from the up/down buttons (ticket 14).

        Only participating scenarios change order. Moved-out scenarios keep
        their array slots, so a later restore returns the scenario to its
        original position in the ordering semantics.
        """

        def change(work: InspectionWorkData) -> InspectionWorkData:
            require_editable(work)
            participating = [s for s in work.scenarios if not s.excluded]
            valid = len(request.scenario_ids) == len(set(request.scenario_ids)) and set(
                request.scenario_ids
            ) == {s.scenario_id for s in participating}
            if not valid:
                raise InspectionWorkInvalidError(
                    [ProjectIssue("scenario_ids", "errors.inspectionWork.scenarioOrderInvalid")]
                )
            ordered = {s.scenario_id: s for s in participating}
            remaining = iter(request.scenario_ids)
            scenarios = [
                scenario if scenario.excluded else ordered[next(remaining)]
                for scenario in work.scenarios
            ]
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def answer_decision(self, request: InspectionAnswerRequest) -> InspectionWorkResponse:
        """Persist one single-choice decision answer under revision protection.

        The frontend only redraws the active path after this returns success,
        so a rejected answer leaves both stored data and screen unchanged.
        """

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenarios: list[InspectionScenario] = []
            found = False
            for scenario in work.scenarios:
                if scenario.scenario_id == request.scenario_id:
                    found = True
                    scenario = record_answer(scenario, request.node_id, request.option_id)
                scenarios.append(scenario)
            if not found:
                raise InspectionWorkNotFoundError
            return work.model_copy(update={"scenarios": scenarios})

        return self._apply_structure_change(request, change)

    def scenario_delete_impact(
        self, raw_path: str, test_item_id: str, target: WorkTarget, scenario_id: str
    ) -> ScenarioDeleteImpact:
        """Read-only preview so the dialog can list affected data first (ticket 10)."""
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            _, work = self._locate(document, standard, test_item_id, target)
            scenario = next(
                (entry for entry in work.scenarios if entry.scenario_id == scenario_id), None
            )
            if scenario is None:
                raise InspectionWorkNotFoundError
            return build_scenario_impact(document, test_item_id, target, scenario)

    def delete_scenario(self, request: InspectionScenarioDeleteRequest) -> InspectionWorkResponse:
        """Permanently remove one scenario and unlink only its material usages (ticket 10).

        Data-bearing content requires an explicit confirmation; an empty frame
        deletes directly. Material originals, screenshots and raw data are
        never moved or deleted: only the usage links stored inside the
        scenario are dropped from the target's materials.
        """
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            chapter_id, work = self._locate(
                document, standard, request.test_item_id, request.target
            )
            if request.expected_revision != work.revision:
                raise InspectionWorkRevisionConflictError(request.expected_revision, work.revision)
            require_editable(work)
            scenario = next(
                (entry for entry in work.scenarios if entry.scenario_id == request.scenario_id),
                None,
            )
            if scenario is None:
                raise InspectionWorkNotFoundError
            group_ids = {group.group_id for node in scenario.nodes for group in node.figure_groups}
            locations = figure_reference_locations(
                work, group_ids, skip_scenario_id=request.scenario_id
            )
            if locations:
                raise InspectionFigureGroupInUseError(locations)
            impact = build_scenario_impact(document, request.test_item_id, request.target, scenario)
            if not impact.empty and not request.confirm:
                raise ScenarioDeleteConfirmRequiredError
            updated = work.model_copy(
                update={
                    "scenarios": [
                        entry
                        for entry in work.scenarios
                        if entry.scenario_id != request.scenario_id
                    ],
                    "revision": work.revision + 1,
                    "status": next_status(work.status, "", structure_changed=True),
                }
            )
            document = self._replace_work(document, request.test_item_id, request.target, updated)
            document = self._unlink_scenario_usages(
                document, request.test_item_id, request.target, scenario
            )
            self._persist(resolved, document)
            return self._work_response(
                document, chapter_id, request.test_item_id, updated, standard
            )

    def _apply_structure_change(
        self,
        request: StructureCommandRequest,
        change: Callable[[InspectionWorkData], InspectionWorkData],
    ) -> InspectionWorkResponse:
        """Run one structure command under the project lock with revision protection."""
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            chapter_id, work = self._locate(
                document, standard, request.test_item_id, request.target
            )
            if request.expected_revision != work.revision:
                raise InspectionWorkRevisionConflictError(request.expected_revision, work.revision)
            require_editable(work)
            updated = change(work)
            entry = document.inspection_work.test_items[request.test_item_id]
            issues = validate_canvas(updated.common_steps, updated.scenarios)
            issues.extend(
                validate_field_references(
                    entry.common_fields, updated.common_steps, updated.scenarios
                )
            )
            materials = self._target_materials(document, request.test_item_id, request.target)
            issues.extend(
                validate_figure_groups(
                    updated.common_steps, updated.scenarios, set(materials.photos)
                )
            )
            issues.extend(validate_figure_references(updated.common_steps, updated.scenarios))
            if issues:
                raise InspectionWorkInvalidError(issues)
            updated = updated.model_copy(
                update={
                    "revision": work.revision + 1,
                    "status": next_status(work.status, "", structure_changed=True),
                }
            )
            document = self._replace_work(document, request.test_item_id, request.target, updated)
            self._persist(resolved, document)
            return self._work_response(
                document, chapter_id, request.test_item_id, updated, standard
            )

    def add_figure_group(
        self, request: InspectionFigureGroupCreateRequest
    ) -> InspectionWorkResponse:
        """Append one empty report figure group to an operation node (ticket 17)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            node = figure_node_of(work, request.scenario_id, request.node_id)
            if node.kind != "operation":
                raise InspectionWorkInvalidError(
                    [
                        ProjectIssue(
                            "node_id",
                            "errors.inspectionWork.figureGroupsOnlyOnOperation",
                        )
                    ]
                )
            updated = node.model_copy(
                update={
                    "figure_groups": [
                        *node.figure_groups,
                        InspectionFigureGroup(group_id=uuid.uuid4().hex),
                    ]
                }
            )
            return replace_figure_node(work, request.scenario_id, node.node_id, updated)

        return self._apply_structure_change(request, change)

    def delete_figure_group(
        self, request: InspectionFigureGroupDeleteRequest
    ) -> InspectionWorkResponse:
        """Delete one figure group; text still referencing it is refused (ticket 17)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            node = figure_node_of(work, request.scenario_id, request.node_id)
            if not any(group.group_id == request.group_id for group in node.figure_groups):
                raise InspectionFigureGroupNotFoundError
            locations = figure_reference_locations(work, {request.group_id})
            if locations:
                raise InspectionFigureGroupInUseError(locations)
            updated = node.model_copy(
                update={
                    "figure_groups": [
                        group for group in node.figure_groups if group.group_id != request.group_id
                    ]
                }
            )
            return replace_figure_node(work, request.scenario_id, node.node_id, updated)

        return self._apply_structure_change(request, change)

    def add_figure_usage(
        self, request: InspectionFigureUsageCreateRequest
    ) -> InspectionWorkResponse:
        """Link one photo of this target's photo area into a figure group (ticket 17).

        The material id is validated against this work's own photo area by the
        shared figure validation, so a usage can never point at another target
        or at a record that no longer exists.
        """

        def change(work: InspectionWorkData) -> InspectionWorkData:
            node = figure_node_of(work, request.scenario_id, request.node_id)
            group = next(
                (entry for entry in node.figure_groups if entry.group_id == request.group_id),
                None,
            )
            if group is None:
                raise InspectionFigureGroupNotFoundError
            updated_group = group.model_copy(
                update={
                    "usages": [
                        *group.usages,
                        InspectionFigureUsage(
                            usage_id=uuid.uuid4().hex,
                            material_id=request.material_id,
                        ),
                    ]
                }
            )
            updated = node.model_copy(
                update={
                    "figure_groups": [
                        updated_group if entry.group_id == request.group_id else entry
                        for entry in node.figure_groups
                    ]
                }
            )
            return replace_figure_node(work, request.scenario_id, node.node_id, updated)

        return self._apply_structure_change(request, change)

    def delete_figure_usage(
        self, request: InspectionFigureUsageDeleteRequest
    ) -> InspectionWorkResponse:
        """Unlink one usage position; the original photo material is untouched."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            def strip(node: InspectionCanvasNode) -> InspectionCanvasNode | None:
                found = False
                groups: list[InspectionFigureGroup] = []
                for group in node.figure_groups:
                    usages = [usage for usage in group.usages if usage.usage_id != request.usage_id]
                    if len(usages) != len(group.usages):
                        found = True
                        group = group.model_copy(update={"usages": usages})
                    groups.append(group)
                if not found:
                    return None
                return node.model_copy(update={"figure_groups": groups})

            for step in work.common_steps:
                updated = strip(step)
                if updated is not None:
                    return replace_figure_node(work, None, step.node_id, updated)
            for scenario in work.scenarios:
                for node in scenario.nodes:
                    updated = strip(node)
                    if updated is not None:
                        return replace_figure_node(
                            work, scenario.scenario_id, node.node_id, updated
                        )
            raise InspectionFigureUsageNotFoundError

        return self._apply_structure_change(request, change)

    def switch_mode(self, request: InspectionModeSwitchRequest) -> InspectionTestItemNav:
        """Switch the enabled mode of one test item as a dedicated command.

        Only the mode field changes; existing works of the now-disabled mode are
        kept untouched, and the first switch to a mode creates blank works without
        copying or merging anything from the other mode.
        """
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            _, item = self._require_item(document, standard, request.test_item_id)
            if len(item.targets) < 2:
                raise InspectionModeNotApplicableError

            entries = dict(document.inspection_work.test_items)
            entry = entries[request.test_item_id]
            mode_changed = entry.mode != request.mode
            if mode_changed:
                entries[request.test_item_id] = entry.model_copy(update={"mode": request.mode})
                document = document.model_copy(
                    update={
                        "inspection_work": document.inspection_work.model_copy(
                            update={"test_items": entries}
                        )
                    }
                )
            document, created = self._ensure_works(document, standard)
            if prepared or mode_changed or created:
                self._persist(resolved, document)
            return self._item_nav(item, document.inspection_work.test_items[request.test_item_id])

    def structure_copy(self, request: InspectionStructureCopyRequest) -> InspectionWorkResponse:
        """Copy re-executable flow structure across works as one command (ticket 21).

        Both works are addressed explicitly and the direction must be legal,
        so nothing is guessed or merged. An empty destination accepts the copy
        directly; a destination that already holds content is only replaced
        when the caller confirms the complete overwrite. The whole change -
        structure, execution data reset and the material usage links derived
        from it - is written in one atomic save, so a failure leaves both the
        destination work and its materials exactly as they were.
        """
        if not legal_copy_pair(request.source_target, request.destination_target):
            raise InspectionCopyPairInvalidError
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            chapter_id, _ = self._require_item(document, standard, request.test_item_id)
            entry, source, destination = self._copy_works(
                document,
                standard,
                request.test_item_id,
                request.source_target,
                request.destination_target,
            )
            if work_has_content(destination) and not request.overwrite:
                raise InspectionCopyTargetOccupiedError

            updated = copy_work_structure(source, destination)
            issues = validate_canvas(updated.common_steps, updated.scenarios)
            issues.extend(
                validate_field_references(
                    entry.common_fields, updated.common_steps, updated.scenarios
                )
            )
            materials = self._target_materials(
                document, request.test_item_id, request.destination_target
            )
            issues.extend(
                validate_figure_groups(
                    updated.common_steps, updated.scenarios, set(materials.photos)
                )
            )
            issues.extend(validate_figure_references(updated.common_steps, updated.scenarios))
            if issues:
                raise InspectionWorkInvalidError(issues)

            document = self._replace_work(
                document, request.test_item_id, request.destination_target, updated
            )
            self._persist(resolved, document)
            return self._work_response(
                document, chapter_id, request.test_item_id, updated, standard
            )

    def structure_copy_impact(
        self, raw_path: str, test_item_id: str, source: WorkTarget, destination: WorkTarget
    ) -> InspectionStructureCopyImpact:
        """Count every category a complete overwrite would clear (ticket 21).

        The counts feed the confirmation dialog, so they describe the
        destination work only; the source is checked for existence so the
        dialog can never be opened for an impossible copy.
        """
        if not legal_copy_pair(source, destination):
            raise InspectionCopyPairInvalidError
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            _entry, _source, work = self._copy_works(
                document, standard, test_item_id, source, destination
            )
            scenario_nodes = [node for scenario in work.scenarios for node in scenario.nodes]
            field_value_count = sum(
                1 for value in work.common_field_values.values() if value
            ) + sum(
                1
                for scenario in work.scenarios
                for value in scenario.field_values.values()
                if value
            )
            return InspectionStructureCopyImpact(
                source_target=source,
                destination_target=destination,
                destination_status=work.status,
                common_step_count=len(work.common_steps),
                scenario_count=len(work.scenarios),
                node_count=len(work.common_steps) + len(scenario_nodes),
                connection_count=sum(len(scenario.connections) for scenario in work.scenarios),
                field_value_count=field_value_count,
                tool_count=len(work.tool_ids),
                tools_state=work.tools_state,
                answer_count=sum(len(scenario.answers) for scenario in work.scenarios),
                result_count=sum(1 for node in scenario_nodes if node.kind == "result"),
                condition_count=sum(1 for value in work.condition_values.values() if value)
                + (1 if work.not_applicable else 0),
                figure_usage_count=len(work_figure_usages(work)),
                empty=not work_has_content(work),
            )

    def fields(
        self, raw_path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionFieldsResponse:
        """Field management panel read model for one test item and work."""
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            return self._fields_response(document, standard, test_item_id, target)

    def create_common_field(
        self, request: InspectionFieldCreateRequest
    ) -> InspectionFieldsResponse:
        """Add one test-item common field definition shared by every work."""
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            self._locate(document, standard, request.test_item_id, request.target)
            entry = document.inspection_work.test_items[request.test_item_id]
            name = normalize_single_line(request.name)
            validate_field_name(name, entry.common_fields)
            definition = InspectionFieldDefinition(field_id=uuid.uuid4().hex, name=name)
            document = self._replace_common_fields(
                document,
                request.test_item_id,
                {**entry.common_fields, definition.field_id: definition},
            )
            self._persist(resolved, document)
            return self._fields_response(document, standard, request.test_item_id, request.target)

    def create_scenario_field(
        self, request: InspectionScenarioFieldCreateRequest
    ) -> InspectionWorkResponse:
        """Add one scenario-scoped field to the addressed scenario (ticket 11)."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenario = scenario_of(work, request.scenario_id)
            name = normalize_single_line(request.name)
            validate_field_name(name, scenario.fields)
            definition = InspectionFieldDefinition(field_id=uuid.uuid4().hex, name=name)
            updated = scenario.model_copy(
                update={"fields": {**scenario.fields, definition.field_id: definition}}
            )
            return with_scenario(work, updated)

        return self._apply_structure_change(request, change)

    def update_scenario_field(
        self, request: InspectionScenarioFieldUpdateRequest
    ) -> InspectionWorkResponse:
        """Rename one scenario field; tokens keep pointing at the stable id."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenario = scenario_of(work, request.scenario_id)
            existing = scenario.fields.get(request.field_id)
            if existing is None:
                raise InspectionFieldNotFoundError
            name = normalize_single_line(request.name)
            others = {
                field_id: definition
                for field_id, definition in scenario.fields.items()
                if field_id != request.field_id
            }
            validate_field_name(name, others)
            renamed = existing.model_copy(update={"name": name})
            fields = {
                field_id: renamed if field_id == request.field_id else definition
                for field_id, definition in scenario.fields.items()
            }
            return with_scenario(work, scenario.model_copy(update={"fields": fields}))

        return self._apply_structure_change(request, change)

    def update_common_field(
        self, request: InspectionFieldUpdateRequest
    ) -> InspectionFieldsResponse:
        """Rename one common field; every stored token keeps its stable id."""
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            self._locate(document, standard, request.test_item_id, request.target)
            entry = document.inspection_work.test_items[request.test_item_id]
            existing = entry.common_fields.get(request.field_id)
            if existing is None:
                raise InspectionFieldNotFoundError
            name = normalize_single_line(request.name)
            others = {
                field_id: definition
                for field_id, definition in entry.common_fields.items()
                if field_id != request.field_id
            }
            validate_field_name(name, others)
            renamed = existing.model_copy(update={"name": name})
            common_fields = {
                field_id: renamed if field_id == request.field_id else definition
                for field_id, definition in entry.common_fields.items()
            }
            document = self._replace_common_fields(document, request.test_item_id, common_fields)
            self._persist(resolved, document)
            return self._fields_response(document, standard, request.test_item_id, request.target)

    def delete_common_field(
        self, request: InspectionFieldDeleteRequest
    ) -> InspectionFieldsResponse:
        """Delete one common field only when nothing references it (ticket 11)."""
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, _ = self._ensure_works(document, standard)
            self._locate(document, standard, request.test_item_id, request.target)
            entry = document.inspection_work.test_items[request.test_item_id]
            if request.field_id not in entry.common_fields:
                raise InspectionFieldNotFoundError
            references = self._common_field_references(entry, request.field_id)
            if references:
                raise InspectionFieldInUseError(
                    [field_reference_location(reference) for reference in references]
                )
            has_value = any(
                work.common_field_values.get(request.field_id) for work in entry.works.values()
            )
            if has_value and not request.confirm:
                raise InspectionFieldConfirmRequiredError
            common_fields = {
                field_id: definition
                for field_id, definition in entry.common_fields.items()
                if field_id != request.field_id
            }
            document = self._replace_common_fields(document, request.test_item_id, common_fields)
            document = self._clear_common_field_value(
                document, request.test_item_id, request.field_id
            )
            self._persist(resolved, document)
            return self._fields_response(document, standard, request.test_item_id, request.target)

    def delete_scenario_field(
        self, request: InspectionScenarioFieldDeleteRequest
    ) -> InspectionWorkResponse:
        """Delete one unreferenced scenario field under revision protection."""

        def change(work: InspectionWorkData) -> InspectionWorkData:
            scenario = scenario_of(work, request.scenario_id)
            if request.field_id not in scenario.fields:
                raise InspectionFieldNotFoundError
            references = field_reference_locations(work, request.field_id)
            if references:
                raise InspectionFieldInUseError(
                    [field_reference_location(reference) for reference in references]
                )
            if scenario.field_values.get(request.field_id) and not request.confirm:
                raise InspectionFieldConfirmRequiredError
            fields = {
                field_id: definition
                for field_id, definition in scenario.fields.items()
                if field_id != request.field_id
            }
            field_values = {
                field_id: value
                for field_id, value in scenario.field_values.items()
                if field_id != request.field_id
            }
            return with_scenario(
                work,
                scenario.model_copy(update={"fields": fields, "field_values": field_values}),
            )

        return self._apply_structure_change(request, change)

    def list_materials(
        self,
        raw_path: str,
        test_item_id: str,
        target: WorkTarget,
        include_inactive: bool = False,
    ) -> InspectionMaterialListResponse:
        """List one destination's materials.

        `include_inactive` keeps a disabled work readable so the inspector can
        recognise where a pre-switch upload landed and copy its materials to
        the current work. The default stays the active-work contract.
        """
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            locate = self._locate_stored_work if include_inactive else self._locate
            locate(document, standard, test_item_id, target)
            materials = self._target_materials(document, test_item_id, target)
            storage = MaterialStorage(resolved)
            response = InspectionMaterialListResponse(
                project_id=document.project_id,
                test_item_id=test_item_id,
                target=target,
                photos=sorted_records(materials.photos, "photo", storage),
                files=sorted_records(materials.files, "file", storage),
            )
        self._publish_material_index(
            resolved, test_item_id, target, materials.photos, materials.files
        )
        # The list is what the canvas fetches just before it asks for every
        # preview, so start the missing thumbnails now, outside the lock and
        # without delaying the response.
        self._prefetch_derivatives(resolved, materials.photos)
        return response

    def material_derived_status(
        self, raw_path: str, test_item_id: str, target: WorkTarget, material_id: str
    ) -> str | None:
        """Derivative state of one committed photo, for the upload centre.

        A completed row only needs a label, so this reads the project without
        the write lock and answers None whenever the record, the file, or the
        destination cannot be resolved; the centre still shows the job.
        """
        try:
            resolved = self._resolve(raw_path)
            document, standard = self._load_for_content(resolved)
            self._locate_stored_work(document, standard, test_item_id, target)
            record = self._target_materials(document, test_item_id, target).photos.get(material_id)
            if record is None:
                return None
            return stored_derived_status(MaterialStorage(resolved), record, "photo")
        except (
            ProjectPathInvalidError,
            ProjectStandardMissingError,
            ProjectStandardCorruptError,
            InspectionWorkNotFoundError,
            OSError,
        ):
            return None

    def scan_materials(
        self, raw_path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionMaterialListResponse:
        """Reconcile the material list with the physical target folder.

        Files written directly by external tools become registered materials;
        registered records whose physical file disappeared keep their metadata
        and are marked missing instead of being removed.
        """
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            self._locate(document, standard, test_item_id, target)
            materials = self._target_materials(document, test_item_id, target)
            photos = dict(materials.photos)
            files = dict(materials.files)
            storage = MaterialStorage(resolved)
            try:
                discovered = scan_target_folder(storage, test_item_id, target)
            except OSError as error:
                raise MaterialWriteError from error

            known = {
                record.relative_path for bucket in (photos, files) for record in bucket.values()
            }
            changed = False
            for item in discovered:
                if item.relative_path in known:
                    continue
                bucket = photos if item.kind == "photo" else files
                serial = next_material_serial(bucket)
                record = MaterialRecordData(
                    material_id=uuid.uuid4().hex,
                    serial=serial,
                    display_name=format_material_display_name(item.kind, serial, ""),
                    original_filename=item.stored_filename,
                    stored_filename=item.stored_filename,
                    relative_path=item.relative_path,
                    size_bytes=item.size,
                    content_type=item.content_type,
                )
                bucket[record.material_id] = record
                changed = True

            for bucket in (photos, files):
                for material_id, record in bucket.items():
                    exists = self._material_file_exists(storage, record)
                    desired: MaterialPresence
                    if exists:
                        desired = "normal"
                    elif record.presence == "missing_confirmed":
                        desired = "missing_confirmed"
                    else:
                        desired = "missing"
                    if record.presence != desired:
                        bucket[material_id] = record.model_copy(update={"presence": desired})
                        changed = True

            if changed:
                updated = self._replace_target_materials(
                    document,
                    test_item_id,
                    target,
                    materials.model_copy(update={"photos": photos, "files": files}),
                )
                self._persist(resolved, updated)
            response = InspectionMaterialListResponse(
                project_id=document.project_id,
                test_item_id=test_item_id,
                target=target,
                photos=sorted_records(photos, "photo", storage),
                files=sorted_records(files, "file", storage),
            )
        self._publish_material_index(resolved, test_item_id, target, photos, files)
        self._prefetch_derivatives(resolved, photos)
        return response

    @staticmethod
    def _prefetch_derivatives(resolved: Path, photos: dict[str, MaterialRecordData]) -> None:
        """Warm the derived copies of a target's photos in the background."""
        storage = MaterialStorage(resolved)
        originals: list[Path] = []
        for record in photos.values():
            try:
                originals.append(storage.resolve(record.relative_path))
            except MaterialPathInvalidError:
                continue
        if originals:
            image_pipeline.prefetch_derivatives(originals)

    @staticmethod
    def _material_file_exists(storage: MaterialStorage, record: MaterialRecordData) -> bool:
        try:
            path = storage.resolve(record.relative_path)
        except MaterialPathInvalidError:
            return False
        return path.is_file()

    def upload_material(
        self,
        raw_path: str,
        test_item_id: str,
        target: WorkTarget,
        filename: str,
        content_type: str,
        stream: BinaryIO,
        commit_gate: Callable[[], None] | None = None,
    ) -> InspectionMaterialRecord:
        """Stream one upload into the target folder and register it atomically.

        The unfinished temp file never receives a material id: the id is only
        assigned after content classification, and a failed metadata commit
        removes the promoted file again. An optional `commit_gate` runs after
        the transfer and before any registration: the caller may refuse the
        commit (for example because the upload session was revoked while the
        file was in flight), which discards the temp file without side effects.
        """
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            try:
                document, prepared = self._ensure_works(document, standard)
                if prepared:
                    self._persist(resolved, document)
            except InspectionWorkWriteError as error:
                raise MaterialWriteError from error
            _, work = self._locate(document, standard, test_item_id, target)
            require_editable(work)

            storage = MaterialStorage(resolved)
            staged = storage.stage(test_item_id, target)
            try:
                size, head = storage.write_stream(staged, stream)
                if commit_gate is not None:
                    commit_gate()
                kind, media = classify_upload(head, filename, content_type)
                if size > size_limit(kind):
                    raise MaterialTooLargeError(size_limit(kind), kind)
                if kind == "photo" and image_pipeline.exceeds_long_edge(staged.path):
                    raise MaterialDimensionsTooLargeError
                material_id = uuid.uuid4().hex
                original_filename = Path(filename.replace("\\", "/")).name
                stored_name = f"{material_id}{stored_suffix(kind, media, original_filename)}"
                relative_path = storage.relative_path(test_item_id, target, kind, stored_name)

                materials = self._target_materials(document, test_item_id, target)
                photos = dict(materials.photos)
                files = dict(materials.files)
                bucket = photos if kind == "photo" else files
                serial = next_material_serial(bucket)
                record = MaterialRecordData(
                    material_id=material_id,
                    serial=serial,
                    display_name=format_material_display_name(kind, serial, ""),
                    original_filename=original_filename,
                    stored_filename=stored_name,
                    relative_path=relative_path,
                    size_bytes=size,
                    content_type=media,
                )
                bucket[material_id] = record

                promoted = storage.promote(staged, kind, stored_name)
                updated = self._replace_target_materials(
                    document,
                    test_item_id,
                    target,
                    materials.model_copy(update={"photos": photos, "files": files}),
                )
                try:
                    self._persist(resolved, updated)
                except InspectionWorkWriteError as error:
                    storage.remove(relative_path)
                    raise MaterialWriteError from error
                if kind == "photo":
                    # Generation happens after the commit, on the background
                    # pool, so a slow HEIC decode never delays the response.
                    image_pipeline.prefetch_derivatives([promoted])
                return record_response(
                    record,
                    kind,
                    image_pipeline.content_version(promoted),
                    image_pipeline.derivative_state(promoted) if kind == "photo" else None,
                )
            finally:
                storage.discard(staged)

    def commit_staged_upload(
        self,
        raw_path: str,
        test_item_id: str,
        target: WorkTarget,
        filename: str,
        content_type: str,
        staged_path: Path,
        size_bytes: int,
        head: bytes,
        commit_gate: Callable[[], None] | None = None,
    ) -> InspectionMaterialRecord:
        """Register an already transferred upload job file as one material.

        The bytes are moved, not copied: the resumable job wrote them under
        its own lock, so the project lock is only held for classification,
        the final rename and the metadata commit.
        """
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            try:
                document, prepared = self._ensure_works(document, standard)
                if prepared:
                    self._persist(resolved, document)
            except InspectionWorkWriteError as error:
                raise MaterialWriteError from error
            _, work = self._locate_stored_work(document, standard, test_item_id, target)
            require_editable(work)
            if commit_gate is not None:
                commit_gate()
            kind, media = classify_upload(head, filename, content_type)
            if size_bytes > size_limit(kind):
                raise MaterialTooLargeError(size_limit(kind), kind)
            if kind == "photo" and image_pipeline.exceeds_long_edge(staged_path):
                raise MaterialDimensionsTooLargeError
            material_id = uuid.uuid4().hex
            original_filename = Path(filename.replace("\\", "/")).name
            stored_name = f"{material_id}{stored_suffix(kind, media, original_filename)}"
            storage = MaterialStorage(resolved)
            relative_path = storage.relative_path(test_item_id, target, kind, stored_name)

            materials = self._target_materials(document, test_item_id, target)
            photos = dict(materials.photos)
            files = dict(materials.files)
            bucket = photos if kind == "photo" else files
            serial = next_material_serial(bucket)
            record = MaterialRecordData(
                material_id=material_id,
                serial=serial,
                display_name=format_material_display_name(kind, serial, ""),
                original_filename=original_filename,
                stored_filename=stored_name,
                relative_path=relative_path,
                size_bytes=size_bytes,
                content_type=media,
            )
            bucket[material_id] = record

            try:
                promoted = storage.promote_staged_path(
                    staged_path, test_item_id, target, kind, stored_name
                )
            except MaterialWriteError:
                raise
            updated = self._replace_target_materials(
                document,
                test_item_id,
                target,
                materials.model_copy(update={"photos": photos, "files": files}),
            )
            try:
                self._persist(resolved, updated)
            except InspectionWorkWriteError as error:
                storage.remove(relative_path)
                raise MaterialWriteError from error
            if kind == "photo":
                # Only after the original and its metadata are durable does the
                # background pipeline start making browser-facing copies.
                image_pipeline.prefetch_derivatives([promoted])
            return record_response(
                record,
                kind,
                image_pipeline.content_version(promoted),
                image_pipeline.derivative_state(promoted) if kind == "photo" else None,
            )

    def update_material_description(
        self, request: InspectionMaterialDescriptionRequest
    ) -> InspectionMaterialRecord:
        """Edit only the display description; id and physical file stay stable."""
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            _, work = self._locate(document, standard, request.test_item_id, request.target)
            require_editable(work)

            description = normalize_single_line(request.description)
            if len(description) > MAX_MATERIAL_DESCRIPTION_LENGTH:
                raise MaterialDescriptionInvalidError
            materials = self._target_materials(document, request.test_item_id, request.target)
            photos = dict(materials.photos)
            files = dict(materials.files)
            if request.material_id in photos:
                kind: MaterialKind = "photo"
                bucket = photos
            elif request.material_id in files:
                kind = "file"
                bucket = files
            else:
                raise MaterialNotFoundError
            record = bucket[request.material_id]
            updated_record = record.model_copy(
                update={
                    "description": description,
                    "display_name": format_material_display_name(kind, record.serial, description),
                }
            )
            bucket[request.material_id] = updated_record
            updated_document = self._replace_target_materials(
                document,
                request.test_item_id,
                request.target,
                materials.model_copy(update={"photos": photos, "files": files}),
            )
            self._persist(resolved, updated_document)
            storage = MaterialStorage(resolved)
            return record_response(
                updated_record,
                kind,
                stored_content_version(storage, updated_record),
                stored_derived_status(storage, updated_record, kind),
            )

    def confirm_material_missing(
        self, request: InspectionMaterialConfirmMissingRequest
    ) -> InspectionMaterialRecord:
        """Hide one lost record from the general list without deleting history."""
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            _, work = self._locate(document, standard, request.test_item_id, request.target)
            require_editable(work)
            materials = self._target_materials(document, request.test_item_id, request.target)
            photos = dict(materials.photos)
            files = dict(materials.files)
            if request.material_id in photos:
                kind: MaterialKind = "photo"
                bucket = photos
            elif request.material_id in files:
                kind = "file"
                bucket = files
            else:
                raise MaterialNotFoundError
            record = bucket[request.material_id]
            if record.presence == "normal":
                raise MaterialNotMissingError
            if record.presence != "missing_confirmed":
                record = record.model_copy(update={"presence": "missing_confirmed"})
                bucket[request.material_id] = record
                updated_document = self._replace_target_materials(
                    document,
                    request.test_item_id,
                    request.target,
                    materials.model_copy(update={"photos": photos, "files": files}),
                )
                self._persist(resolved, updated_document)
            storage = MaterialStorage(resolved)
            return record_response(
                record,
                kind,
                stored_content_version(storage, record),
                stored_derived_status(storage, record, kind),
            )

    def delete_material(self, request: InspectionMaterialDeleteRequest) -> MaterialTrashRecord:
        """Move one unreferenced material into this target's own trash folder.

        The physical file and its metadata move together: the file is renamed
        first and the metadata commit rolls it back, so a failed write never
        leaves a material that only exists on one side.
        """
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            _, work = self._locate(document, standard, request.test_item_id, request.target)
            require_editable(work)
            materials = self._target_materials(document, request.test_item_id, request.target)
            photos = dict(materials.photos)
            files = dict(materials.files)
            if request.material_id in photos:
                kind: MaterialKind = "photo"
                bucket = photos
            elif request.material_id in files:
                kind = "file"
                bucket = files
            else:
                raise MaterialNotFoundError
            record = bucket[request.material_id]
            if record.usage_ids:
                raise MaterialInUseError(usage_locations(work, record.usage_ids))

            storage = MaterialStorage(resolved)
            now = datetime.now()
            deleted_date = now.strftime("%Y-%m-%d")
            trash_folder = storage.trash_dir(
                request.test_item_id, request.target, kind, deleted_date
            )
            try:
                trash_folder.mkdir(parents=True, exist_ok=True)
            except OSError as error:
                raise MaterialWriteError from error

            trash_name = trash_entry_name(
                trash_folder, record.original_filename, record.stored_filename, now
            )
            source = self._existing_material_path(storage, record.relative_path)
            if source is not None:
                storage.move_file(source, trash_folder / trash_name)
            self._remove_material_derived(storage, record.relative_path)

            trash_record = MaterialTrashRecord(
                material_id=record.material_id,
                kind=kind,
                serial=record.serial,
                description=record.description,
                display_name=record.display_name,
                original_filename=record.original_filename,
                stored_filename=trash_name,
                relative_path=storage.trash_relative_path(
                    request.test_item_id, request.target, kind, deleted_date, trash_name
                ),
                original_relative_path=record.relative_path,
                size_bytes=record.size_bytes,
                content_type=record.content_type,
                presence=record.presence,
                deleted_date=deleted_date,
                deleted_at=now.strftime("%Y-%m-%dT%H:%M:%S"),
            )
            del bucket[request.material_id]
            trash_bucket = dict(materials.trash)
            trash_bucket[record.material_id] = trash_record
            updated = self._replace_target_materials(
                document,
                request.test_item_id,
                request.target,
                TargetMaterials(photos=photos, files=files, trash=trash_bucket),
            )
            try:
                self._persist(resolved, updated)
            except InspectionWorkWriteError as error:
                if source is not None:
                    with contextlib.suppress(OSError):
                        os.replace(trash_folder / trash_name, source)
                raise MaterialWriteError from error
            return trash_record

    def restore_material(
        self, request: InspectionMaterialRestoreRequest
    ) -> InspectionMaterialRecord:
        """Return one trashed material to its photo area or file room.

        Usage links are never rebuilt: a restored photo starts as unused, and
        a conflicting destination name is numbered automatically instead of
        overwriting the material that is already there.
        """
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            _, work = self._locate(document, standard, request.test_item_id, request.target)
            require_editable(work)
            materials = self._target_materials(document, request.test_item_id, request.target)
            trash_bucket = dict(materials.trash)
            entry = trash_bucket.get(request.material_id)
            if entry is None:
                raise MaterialNotFoundError
            photos = dict(materials.photos)
            files = dict(materials.files)
            bucket = photos if entry.kind == "photo" else files

            storage = MaterialStorage(resolved)
            destination_dir = storage.material_dir(request.test_item_id, request.target, entry.kind)
            try:
                destination_dir.mkdir(parents=True, exist_ok=True)
            except OSError as error:
                raise MaterialWriteError from error
            restored_name = restore_entry_name(
                destination_dir, entry.original_filename, entry.stored_filename
            )
            source = self._existing_material_path(storage, entry.relative_path)
            if source is not None:
                storage.move_file(source, destination_dir / restored_name)
                presence: MaterialPresence = "normal"
            elif entry.presence == "missing_confirmed":
                presence = "missing_confirmed"
            else:
                presence = "missing"

            record = MaterialRecordData(
                material_id=entry.material_id,
                serial=entry.serial,
                description=entry.description,
                display_name=entry.display_name,
                original_filename=entry.original_filename,
                stored_filename=restored_name,
                relative_path=storage.relative_path(
                    request.test_item_id, request.target, entry.kind, restored_name
                ),
                size_bytes=entry.size_bytes,
                content_type=entry.content_type,
                presence=presence,
                usage_ids=[],
            )
            del trash_bucket[request.material_id]
            bucket[record.material_id] = record
            updated = materials.model_copy(
                update={"photos": photos, "files": files, "trash": trash_bucket}
            )
            try:
                self._persist(
                    resolved,
                    self._replace_target_materials(
                        document, request.test_item_id, request.target, updated
                    ),
                )
            except InspectionWorkWriteError as error:
                if source is not None:
                    with contextlib.suppress(OSError):
                        os.replace(destination_dir / restored_name, source)
                raise MaterialWriteError from error
            restored = destination_dir / restored_name
            if source is not None and entry.kind == "photo":
                image_pipeline.ensure_thumbnail(restored)
                image_pipeline.ensure_display_copy(restored)
            return record_response(
                record,
                entry.kind,
                image_pipeline.content_version(restored),
                image_pipeline.derivative_state(restored) if entry.kind == "photo" else None,
            )

    def copy_material(self, request: InspectionMaterialCopyRequest) -> InspectionMaterialRecord:
        """Create an independent material copy in another inspection target.

        The copy gets a new material id, its own physical file, and its own
        metadata without any usage link, so both materials live separate
        lifecycles from here on.
        """
        if request.source_target == request.destination_target:
            raise MaterialCopySameTargetError
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            _, source_work = self._locate_stored_work(
                document, standard, request.test_item_id, request.source_target
            )
            require_editable(source_work)
            _, destination_work = self._locate(
                document, standard, request.test_item_id, request.destination_target
            )
            require_editable(destination_work)

            source_materials = self._target_materials(
                document, request.test_item_id, request.source_target
            )
            if request.material_id in source_materials.photos:
                kind: MaterialKind = "photo"
                source_record = source_materials.photos[request.material_id]
            elif request.material_id in source_materials.files:
                kind = "file"
                source_record = source_materials.files[request.material_id]
            else:
                raise MaterialNotFoundError

            storage = MaterialStorage(resolved)
            if self._existing_material_path(storage, source_record.relative_path) is None:
                raise MaterialCopySourceInvalidError

            destination_materials = self._target_materials(
                document, request.test_item_id, request.destination_target
            )
            photos = dict(destination_materials.photos)
            files = dict(destination_materials.files)
            bucket = photos if kind == "photo" else files
            serial = next_material_serial(bucket)
            copy_id = uuid.uuid4().hex
            suffix = stored_suffix(
                kind, source_record.content_type, source_record.original_filename
            )
            stored_name = f"{copy_id}{suffix}"
            relative_path = storage.clone_file(
                source_record.relative_path,
                request.test_item_id,
                request.destination_target,
                kind,
                stored_name,
            )
            record = MaterialRecordData(
                material_id=copy_id,
                serial=serial,
                description=source_record.description,
                display_name=format_material_display_name(kind, serial, source_record.description),
                original_filename=source_record.original_filename,
                stored_filename=stored_name,
                relative_path=relative_path,
                size_bytes=source_record.size_bytes,
                content_type=source_record.content_type,
                presence="normal",
                usage_ids=[],
            )
            bucket[copy_id] = record
            updated = destination_materials.model_copy(update={"photos": photos, "files": files})
            try:
                self._persist(
                    resolved,
                    self._replace_target_materials(
                        document, request.test_item_id, request.destination_target, updated
                    ),
                )
            except InspectionWorkWriteError as error:
                storage.remove(relative_path)
                raise MaterialWriteError from error
            if kind == "photo":
                copied = storage.resolve(relative_path)
                image_pipeline.ensure_thumbnail(copied)
                image_pipeline.ensure_display_copy(copied)
            return record_response(
                record,
                kind,
                stored_content_version(storage, record),
                stored_derived_status(storage, record, kind),
            )

    def purge_material(self, request: InspectionMaterialPurgeRequest) -> MaterialTrashRecord:
        """Permanently delete one trashed material as a single operation.

        The file is first renamed to a tombstone, then the metadata commit
        decides the outcome: a failed commit renames the file back, and only
        a committed metadata removal deletes the tombstone for good, so no
        half state survives either failure.
        """
        if not request.confirm:
            raise MaterialPurgeConfirmRequiredError
        resolved = self._resolve(request.path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            _, work = self._locate(document, standard, request.test_item_id, request.target)
            require_editable(work)
            materials = self._target_materials(document, request.test_item_id, request.target)
            trash_bucket = dict(materials.trash)
            entry = trash_bucket.get(request.material_id)
            if entry is None:
                raise MaterialNotFoundError

            storage = MaterialStorage(resolved)
            source = self._existing_material_path(storage, entry.relative_path)
            tombstone: Path | None = None
            if source is not None:
                tombstone = source.with_name(f".{source.name}.deleting-{uuid.uuid4().hex}")
                try:
                    os.replace(source, tombstone)
                except OSError as error:
                    raise MaterialWriteError from error

            del trash_bucket[request.material_id]
            updated = self._replace_target_materials(
                document,
                request.test_item_id,
                request.target,
                materials.model_copy(update={"trash": trash_bucket}),
            )
            try:
                self._persist(resolved, updated)
            except InspectionWorkWriteError as error:
                if tombstone is not None and source is not None:
                    with contextlib.suppress(OSError):
                        os.replace(tombstone, source)
                raise MaterialWriteError from error

            if tombstone is not None and source is not None:
                try:
                    tombstone.unlink()
                except OSError as error:
                    with contextlib.suppress(InspectionWorkWriteError):
                        self._persist(resolved, document)
                    with contextlib.suppress(OSError):
                        os.replace(tombstone, source)
                    raise MaterialWriteError from error
            # Older projects may still carry a thumb from before the lifecycle
            # cleanup; purging the original must not leave it addressable.
            self._remove_material_derived(storage, entry.original_relative_path)
            self._remove_material_derived(storage, entry.relative_path)
            return entry

    def list_material_trash(
        self, raw_path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionMaterialTrashListResponse:
        """Read this target's own trash, newest deletion date first."""
        resolved = self._resolve(raw_path)
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
            self._locate(document, standard, test_item_id, target)
            materials = self._target_materials(document, test_item_id, target)
            ordered = sorted(materials.trash.values(), key=lambda entry: (entry.kind, entry.serial))
            ordered = sorted(ordered, key=lambda entry: entry.deleted_date, reverse=True)
            return InspectionMaterialTrashListResponse(
                project_id=document.project_id,
                test_item_id=test_item_id,
                target=target,
                items=ordered,
            )

    @staticmethod
    def _existing_material_path(storage: MaterialStorage, relative_path: str) -> Path | None:
        """The physical file of a stored path, or None when it is absent."""
        try:
            candidate = storage.resolve(relative_path)
        except MaterialPathInvalidError:
            return None
        return candidate if candidate.is_file() else None

    @staticmethod
    def _remove_material_derived(storage: MaterialStorage, relative_path: str) -> None:
        """Drop every derived file of a stored path, even when the original is gone."""
        try:
            original = storage.resolve(relative_path)
        except MaterialPathInvalidError:
            return
        image_pipeline.remove_derived(original)

    def material_content(
        self,
        raw_path: str,
        test_item_id: str,
        target: WorkTarget,
        material_id: str,
        variant: Literal["original", "display", "thumb"] = "display",
    ) -> tuple[ServedImage, MaterialKind, str]:
        resolved = self._resolve(raw_path)
        # The material list has usually resolved this path already. Content
        # requests are read-only, so they use that index instead of reading
        # project.json and the standard for every canvas preview. Only a miss
        # does the read; it never takes the write lock just to serve bytes, and
        # the atomic project.json replace keeps a concurrent save invisible.
        indexed = self._material_from_index(resolved, test_item_id, target, material_id)
        if indexed is not None:
            path, kind, content_type, original_filename = indexed
        else:
            document, standard = self._load_for_content(resolved)
            self._locate(document, standard, test_item_id, target)
            materials = self._target_materials(document, test_item_id, target)
            if material_id in materials.photos:
                kind = "photo"
                record = materials.photos[material_id]
            elif material_id in materials.files:
                kind = "file"
                record = materials.files[material_id]
            else:
                raise MaterialNotFoundError
            storage = MaterialStorage(resolved)
            try:
                path = storage.resolve(record.relative_path)
            except MaterialPathInvalidError as error:
                raise MaterialNotFoundError from error
            if not path.is_file():
                raise MaterialNotFoundError
            content_type = record.content_type
            original_filename = record.original_filename
            self._index_material(
                resolved,
                test_item_id,
                target,
                material_id,
                (path, kind, content_type, original_filename),
            )
        served = resolve_image_variant(
            path,
            variant,
            derived=kind == "photo",
            fallback_media_type=content_type,
        )
        return served, kind, original_filename

    @staticmethod
    def _project_signature(resolved: Path) -> tuple[int, int] | None:
        """Cheap identity of `project.json`: any save changes it."""
        try:
            stat_result = (resolved / "project.json").stat()
        except OSError:
            return None
        return stat_result.st_mtime_ns, stat_result.st_size

    def _material_from_index(
        self, resolved: Path, test_item_id: str, target: WorkTarget, material_id: str
    ) -> MaterialIndexEntry | None:
        signature = self._project_signature(resolved)
        if signature is None:
            return None
        with self._material_index_lock:
            entry = self._material_index.get(resolved)
        if entry is None or entry[0] != signature:
            return None
        indexed = entry[1].get((test_item_id, target, material_id))
        if indexed is None or not indexed[0].is_file():
            return None
        return indexed

    def _index_material(
        self,
        resolved: Path,
        test_item_id: str,
        target: WorkTarget,
        material_id: str,
        entry: MaterialIndexEntry,
    ) -> None:
        """Add one resolved path, but only while the published index is current."""
        signature = self._project_signature(resolved)
        if signature is None:
            return
        key = (test_item_id, target, material_id)
        with self._material_index_lock:
            cached = self._material_index.get(resolved)
            if cached is None or cached[0] != signature:
                self._material_index[resolved] = (signature, {key: entry})
            else:
                cached[1][key] = entry

    def _publish_material_index(
        self,
        resolved: Path,
        test_item_id: str,
        target: WorkTarget,
        photos: dict[str, MaterialRecordData],
        files: dict[str, MaterialRecordData],
    ) -> None:
        """Record every material of one target after a list has resolved them."""
        signature = self._project_signature(resolved)
        if signature is None:
            return
        storage = MaterialStorage(resolved)
        index: dict[MaterialIndexKey, MaterialIndexEntry] = {}
        buckets: tuple[tuple[MaterialKind, dict[str, MaterialRecordData]], ...] = (
            ("photo", photos),
            ("file", files),
        )
        for kind, bucket in buckets:
            for material_id, record in bucket.items():
                try:
                    path = storage.resolve(record.relative_path)
                except MaterialPathInvalidError:
                    continue
                index[(test_item_id, target, material_id)] = (
                    path,
                    kind,
                    record.content_type,
                    record.original_filename,
                )
        with self._material_index_lock:
            self._material_index[resolved] = (signature, index)

    def _resolve(self, raw_path: str) -> Path:
        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        return resolved

    @staticmethod
    def _validate_tools(
        document: ProjectDocument,
        test_item_id: str,
        tools_state: WorkToolState,
        tool_ids: list[str],
    ) -> None:
        """Enforce the three mutually exclusive tool states of one work.

        Unconfirmed keeps the selection empty, using needs at least one
        project tool that joined this test item, and N/A forbids any tool.
        """
        if tools_state == "using" and not tool_ids:
            raise InspectionWorkInvalidError(
                [ProjectIssue("tools_state", "errors.inspectionWork.toolsRequired")]
            )
        if tools_state == "na" and tool_ids:
            raise InspectionWorkInvalidError(
                [ProjectIssue("tool_ids", "errors.inspectionWork.toolsNotApplicable")]
            )
        if tools_state == "unconfirmed" and tool_ids:
            raise InspectionWorkInvalidError(
                [ProjectIssue("tools_state", "errors.inspectionWork.toolsUnconfirmed")]
            )
        known = {tool.tool_id: tool for tool in document.tools}
        for tool_id in tool_ids:
            tool = known.get(tool_id)
            if tool is None:
                raise InspectionWorkInvalidError(
                    [ProjectIssue("tool_ids", "errors.inspectionWork.toolUnknown")]
                )
            if test_item_id not in tool.test_item_ids:
                raise InspectionWorkInvalidError(
                    [ProjectIssue("tool_ids", "errors.inspectionWork.toolNotAvailable")]
                )

    def _load(self, resolved: Path) -> tuple[ProjectDocument, StandardDocument]:
        document = load_project_document(resolved)
        return document, self._require_bound_standard(document)

    def _load_for_content(self, resolved: Path) -> tuple[ProjectDocument, StandardDocument]:
        """Load a document for a read-only request without queueing on the lock.

        Most requests only read. The one case that writes is `_ensure_works`
        preparing legal works for a project that has never been opened; that
        case re-reads under the project lock before persisting, so a concurrent
        save cannot be overwritten by a stale copy.
        """
        document, standard = self._load(resolved)
        document, prepared = self._ensure_works(document, standard)
        if not prepared:
            return document, standard
        with project_lock(resolved):
            document, standard = self._load(resolved)
            document, prepared = self._ensure_works(document, standard)
            if prepared:
                self._persist(resolved, document)
        return document, standard

    def _require_bound_standard(self, document: ProjectDocument) -> StandardDocument:
        try:
            standard = self._standards.get(document.standard_version_id)
        except StandardNotFoundError as error:
            raise ProjectStandardMissingError from error
        except StandardCorruptError as error:
            raise ProjectStandardCorruptError from error
        if (
            standard.standard_id != document.standard_id
            or standard.version != document.standard_version
        ):
            raise ProjectStandardMissingError
        return standard

    def _ensure_works(
        self, document: ProjectDocument, standard: StandardDocument
    ) -> tuple[ProjectDocument, bool]:
        """Prepare legal works for every in-scope test item; never deletes existing data."""
        scope = set(document.chapter_ids)
        entries = dict(document.inspection_work.test_items)
        changed = False
        for chapter in standard.chapters:
            if chapter.chapter_id not in scope:
                continue
            for item in chapter.test_items:
                entry = entries.get(item.test_item_id)
                if entry is None:
                    entry = InspectionTestItemWork(mode=default_mode(item), works={})
                    entries[item.test_item_id] = entry
                    changed = True
                for target in active_targets(item, entry.mode):
                    if target in entry.works:
                        continue
                    entry.works[target] = InspectionWorkData(
                        work_id=uuid.uuid4().hex,
                        target=target,
                    )
                    changed = True
        if not changed:
            return document, False
        updated = document.model_copy(
            update={
                "inspection_work": document.inspection_work.model_copy(
                    update={"test_items": entries}
                )
            }
        )
        return updated, True

    def _locate(
        self,
        document: ProjectDocument,
        standard: StandardDocument,
        test_item_id: str,
        target: WorkTarget,
    ) -> tuple[str, InspectionWorkData]:
        chapter_id, item = self._require_item(document, standard, test_item_id)
        if target not in legal_work_targets(item):
            raise InspectionWorkNotFoundError
        entry = document.inspection_work.test_items.get(test_item_id)
        mode = entry.mode if entry is not None else None
        if target not in active_targets(item, mode):
            raise InspectionWorkInactiveError
        work = entry.works.get(target) if entry is not None else None
        if work is None:
            raise InspectionWorkNotFoundError
        return chapter_id, work

    def _locate_stored_work(
        self,
        document: ProjectDocument,
        standard: StandardDocument,
        test_item_id: str,
        target: WorkTarget,
    ) -> tuple[str, InspectionWorkData]:
        """Resolve a stored work whether or not its mode is enabled now.

        A job that was queued before a mode switch still completes into its
        original destination, and an explicit material copy may read a work
        the current mode disabled. Reading or editing that work through the
        regular work endpoints stays refused; only the stored record and its
        materials are addressable here.
        """
        chapter_id, item = self._require_item(document, standard, test_item_id)
        if target not in legal_work_targets(item):
            raise InspectionWorkNotFoundError
        entry = document.inspection_work.test_items.get(test_item_id)
        work = entry.works.get(target) if entry is not None else None
        if work is None:
            raise InspectionWorkNotFoundError
        return chapter_id, work

    def _copy_works(
        self,
        document: ProjectDocument,
        standard: StandardDocument,
        test_item_id: str,
        source_target: WorkTarget,
        destination_target: WorkTarget,
    ) -> tuple[InspectionTestItemWork, InspectionWorkData, InspectionWorkData]:
        """Resolve both ends of a copy command.

        Unlike `_locate`, disabled works stay addressable: a copy is exactly
        the operation that moves structure in or out of the mode that is
        currently switched off.
        """
        _, item = self._require_item(document, standard, test_item_id)
        entry = document.inspection_work.test_items[test_item_id]
        source = entry.works.get(source_target)
        destination = entry.works.get(destination_target)
        if (
            source is None
            or destination is None
            or source_target not in legal_work_targets(item)
            or destination_target not in legal_work_targets(item)
        ):
            raise InspectionWorkNotFoundError
        return entry, source, destination

    def _require_item(
        self,
        document: ProjectDocument,
        standard: StandardDocument,
        test_item_id: str,
    ) -> tuple[str, TestItem]:
        scope = set(document.chapter_ids)
        for chapter in standard.chapters:
            if chapter.chapter_id not in scope:
                continue
            for item in chapter.test_items:
                if item.test_item_id == test_item_id:
                    return chapter.chapter_id, item
        raise InspectionWorkNotFoundError

    def _replace_work(
        self,
        document: ProjectDocument,
        test_item_id: str,
        target: WorkTarget,
        work: InspectionWorkData,
    ) -> ProjectDocument:
        entries = dict(document.inspection_work.test_items)
        entry = entries.get(test_item_id)
        if entry is None:
            raise InspectionWorkNotFoundError
        works = dict(entry.works)
        works[target] = work
        entries[test_item_id] = entry.model_copy(update={"works": works})
        replaced = document.model_copy(
            update={
                "inspection_work": document.inspection_work.model_copy(
                    update={"test_items": entries}
                )
            }
        )
        # Every structure write re-derives the material usage links from the
        # saved figure groups, so removing a usage position never strands a
        # material record that points at nothing.
        return self._reconcile_material_usages(replaced, test_item_id, target, work)

    @staticmethod
    def _reconcile_material_usages(
        document: ProjectDocument,
        test_item_id: str,
        target: WorkTarget,
        work: InspectionWorkData,
    ) -> ProjectDocument:
        materials = document.inspection_work.materials.get(test_item_id, {}).get(target)
        if materials is None:
            return document
        usage_by_material: dict[str, list[str]] = {}
        for usage in work_figure_usages(work):
            usage_by_material.setdefault(usage.material_id, []).append(usage.usage_id)
        photos = dict(materials.photos)
        files = dict(materials.files)
        changed = False
        for bucket in (photos, files):
            for material_id, record in bucket.items():
                desired = usage_by_material.get(material_id, [])
                if record.usage_ids != desired:
                    bucket[material_id] = record.model_copy(update={"usage_ids": desired})
                    changed = True
        if not changed:
            return document
        return InspectionWorkService._replace_target_materials(
            document,
            test_item_id,
            target,
            materials.model_copy(update={"photos": photos, "files": files}),
        )

    @staticmethod
    def _replace_common_fields(
        document: ProjectDocument,
        test_item_id: str,
        common_fields: dict[str, InspectionFieldDefinition],
    ) -> ProjectDocument:
        entries = dict(document.inspection_work.test_items)
        entry = entries.get(test_item_id)
        if entry is None:
            raise InspectionWorkNotFoundError
        entries[test_item_id] = entry.model_copy(update={"common_fields": common_fields})
        return document.model_copy(
            update={
                "inspection_work": document.inspection_work.model_copy(
                    update={"test_items": entries}
                )
            }
        )

    @staticmethod
    def _clear_common_field_value(
        document: ProjectDocument, test_item_id: str, field_id: str
    ) -> ProjectDocument:
        """Drop one field's value from every work of the test item."""
        entries = dict(document.inspection_work.test_items)
        entry = entries.get(test_item_id)
        if entry is None:
            raise InspectionWorkNotFoundError
        works = {
            target: work.model_copy(
                update={
                    "common_field_values": {
                        key: value
                        for key, value in work.common_field_values.items()
                        if key != field_id
                    }
                }
            )
            for target, work in entry.works.items()
        }
        entries[test_item_id] = entry.model_copy(update={"works": works})
        return document.model_copy(
            update={
                "inspection_work": document.inspection_work.model_copy(
                    update={"test_items": entries}
                )
            }
        )

    @staticmethod
    def _target_materials(
        document: ProjectDocument, test_item_id: str, target: WorkTarget
    ) -> TargetMaterials:
        return document.inspection_work.materials.get(test_item_id, {}).get(
            target, TargetMaterials()
        )

    @staticmethod
    def _replace_target_materials(
        document: ProjectDocument,
        test_item_id: str,
        target: WorkTarget,
        materials: TargetMaterials,
    ) -> ProjectDocument:
        per_item = dict(document.inspection_work.materials.get(test_item_id, {}))
        per_item[target] = materials
        updated = dict(document.inspection_work.materials)
        updated[test_item_id] = per_item
        return document.model_copy(
            update={
                "inspection_work": document.inspection_work.model_copy(
                    update={"materials": updated}
                )
            }
        )

    @staticmethod
    def _unlink_scenario_usages(
        document: ProjectDocument,
        test_item_id: str,
        target: WorkTarget,
        scenario: InspectionScenario,
    ) -> ProjectDocument:
        """Drop only the usage links stored inside the scenario (ticket 10).

        The material records and their physical files stay untouched, so a
        photo referenced only here simply becomes unused.
        """
        content = scenario_content_strings(scenario)
        materials = document.inspection_work.materials.get(test_item_id, {}).get(target)
        if materials is None:
            return document
        photos = dict(materials.photos)
        files = dict(materials.files)
        changed = False
        for bucket in (photos, files):
            for material_id, record in bucket.items():
                remaining = [usage for usage in record.usage_ids if usage not in content]
                if len(remaining) != len(record.usage_ids):
                    bucket[material_id] = record.model_copy(update={"usage_ids": remaining})
                    changed = True
        if not changed:
            return document
        return InspectionWorkService._replace_target_materials(
            document,
            test_item_id,
            target,
            materials.model_copy(update={"photos": photos, "files": files}),
        )

    def _workspace_response(
        self, document: ProjectDocument, standard: StandardDocument
    ) -> InspectionWorkspaceResponse:
        scope = set(document.chapter_ids)
        chapters: list[InspectionChapterNav] = []
        for chapter in standard.chapters:
            if chapter.chapter_id not in scope:
                continue
            items: list[InspectionTestItemNav] = []
            for item in chapter.test_items:
                entry = document.inspection_work.test_items.get(item.test_item_id)
                items.append(self._item_nav(item, entry))
            chapters.append(
                InspectionChapterNav(
                    chapter_id=chapter.chapter_id,
                    name=chapter.name,
                    test_items=items,
                )
            )
        return InspectionWorkspaceResponse(
            project_id=document.project_id,
            standard_version_id=document.standard_version_id,
            chapter_ids=list(document.chapter_ids),
            chapters=chapters,
            progress=build_progress(document, standard),
        )

    def _work_response(
        self,
        document: ProjectDocument,
        chapter_id: str,
        test_item_id: str,
        work: InspectionWorkData,
        standard: StandardDocument,
    ) -> InspectionWorkResponse:
        _, item = self._require_item(document, standard, test_item_id)
        return InspectionWorkResponse(
            project_id=document.project_id,
            chapter_id=chapter_id,
            test_item_id=test_item_id,
            target=work.target,
            work_id=work.work_id,
            status=work.status,
            revision=work.revision,
            note=work.note,
            period=work.period,
            effective_period=effective_period(work.period, document.inspection_period),
            common_steps=work.common_steps,
            scenarios=work.scenarios,
            tools_state=work.tools_state,
            tool_ids=list(work.tool_ids),
            common_field_values=dict(work.common_field_values),
            figure_numbers=figure_numbers(work, test_item_id),
            criteria=list(item.criteria),
            criteria_logic=item.criteria_logic,
            condition_values=dict(work.condition_values),
            not_applicable=work.not_applicable,
            working_result=compute_working_result(
                item.criteria,
                item.criteria_logic,
                work.condition_values,
                work.not_applicable,
            ),
            formal_result=work.formal_result,
            completed_at=work.completed_at,
        )

    @staticmethod
    def _item_nav(item: TestItem, entry: InspectionTestItemWork | None) -> InspectionTestItemNav:
        works: list[InspectionWorkSummary] = []
        mode = entry.mode if entry is not None else None
        if entry is not None:
            enabled = set(active_targets(item, mode))
            for target, work in entry.works.items():
                works.append(
                    InspectionWorkSummary(
                        target=target,
                        work_id=work.work_id,
                        status=work.status,
                        revision=work.revision,
                        is_active=target in enabled,
                    )
                )
        return InspectionTestItemNav(
            test_item_id=item.test_item_id,
            name=item.name,
            targets=list(item.targets),
            mode=mode,
            works=works,
        )

    def _fields_response(
        self,
        document: ProjectDocument,
        standard: StandardDocument,
        test_item_id: str,
        target: WorkTarget,
    ) -> InspectionFieldsResponse:
        """Panel read model: definitions in creation order, values of this work."""
        _, work = self._locate(document, standard, test_item_id, target)
        entry = document.inspection_work.test_items[test_item_id]
        common_fields = [
            InspectionFieldView(
                field_id=definition.field_id,
                name=definition.name,
                value=work.common_field_values.get(definition.field_id, ""),
                references=self._common_field_references(entry, definition.field_id),
            )
            for definition in entry.common_fields.values()
        ]
        scenario_fields = [
            InspectionScenarioFieldView(
                scenario_id=scenario.scenario_id,
                scenario_name=scenario.name,
                fields=[
                    InspectionFieldView(
                        field_id=definition.field_id,
                        name=definition.name,
                        value=scenario.field_values.get(definition.field_id, ""),
                        references=[
                            reference
                            for reference in field_reference_locations(work, definition.field_id)
                            if reference.scenario_id == scenario.scenario_id
                        ],
                    )
                    for definition in scenario.fields.values()
                ],
            )
            for scenario in work.scenarios
            if not scenario.excluded
        ]
        return InspectionFieldsResponse(
            project_id=document.project_id,
            test_item_id=test_item_id,
            target=target,
            revision=work.revision,
            common_fields=common_fields,
            scenario_fields=scenario_fields,
        )

    @staticmethod
    def _common_field_references(
        entry: InspectionTestItemWork, field_id: str
    ) -> list[InspectionFieldReference]:
        """Every token for the field across all works of this test item."""
        return [
            reference
            for work in entry.works.values()
            for reference in field_reference_locations(work, field_id)
        ]

    @staticmethod
    def _persist(resolved: Path, document: ProjectDocument) -> None:
        try:
            write_json(resolved / "project.json", document.model_dump(mode="json"))
        except (OSError, ValueError) as error:
            raise InspectionWorkWriteError from error
