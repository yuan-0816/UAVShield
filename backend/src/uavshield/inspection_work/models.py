"""Contract models for the formal inspection work domain."""

from typing import Literal

from pydantic import BaseModel, Field, StrictInt

from uavshield.errors import ApiError
from uavshield.standards.models import CriterionLogic

StandardTarget = Literal["UAV", "GCS"]
WorkTarget = Literal["UAV", "GCS", "UAV_GCS"]
WorkStatus = Literal["not_started", "in_progress", "completed"]
InspectionMode = Literal["separate", "joint"]
NodeKind = Literal["operation", "decision", "result"]
ScenarioNodeKind = Literal["operation", "decision", "result"]
ResultType = Literal["pass", "fail", "not_applicable"]
HandleSide = Literal["top", "bottom", "left", "right"]
WorkToolState = Literal["unconfirmed", "using", "na"]
MaterialKind = Literal["photo", "file"]
MaterialPresence = Literal["normal", "missing", "missing_confirmed"]

MAX_NOTE_LENGTH = 500
MAX_MATERIAL_DESCRIPTION_LENGTH = 100
MAX_FIELD_NAME_LENGTH = 100
NODE_WIDTH_MIN = 200
NODE_WIDTH_MAX = 480
HANDLE_SIDES: tuple[HandleSide, ...] = ("top", "bottom", "left", "right")

FigureLayout = Literal["single", "double"]


class CanvasPosition(BaseModel):
    """Saved canvas position; layout only, scenario-relative for inner nodes."""

    x: float
    y: float


class InspectionDecisionOption(BaseModel):
    """One named single-choice branch of a decision node (ticket 07)."""

    option_id: str
    text: str = ""


ImageLineWidth = Literal["thin", "medium", "thick"]


class ImageEditPoint(BaseModel):
    """One offset in original image pixel coordinates."""

    x: float = 0.0
    y: float = 0.0


# A rectangle in original image pixel coordinates; annotation rects are
# center-based while the crop is corner-based, matching how each is drawn.
class ImageEditRect(BaseModel):
    x: float
    y: float
    width: float = Field(gt=0)
    height: float = Field(gt=0)


class ImageEditAnnotation(BaseModel):
    """One rectangular annotation box in original image content coordinates.

    The box keeps its own center, size and rotation so it stays glued to the
    evidence it marks while the image transform changes underneath it. Only
    the outline is drawn; the interior stays fully transparent.
    """

    annotation_id: str
    cx: float
    cy: float
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    # Self rotation in degrees, independent of the image rotation.
    rotation: float = 0.0
    # Hex color such as #ff0000; the picker offers presets plus a custom hue.
    color: str = Field(pattern=r"^#[0-9A-Fa-f]{6}$")
    # Stroke width in original image pixels (ticket 08). Legacy semantic
    # values are still accepted on read and normalized to pixels on save.
    line_width: float | ImageLineWidth = "medium"


class ImageEditState(BaseModel):
    """Non-destructive edit state of one figure usage (ticket 18).

    Every value is kept in the original image pixel coordinate system of the
    stored material, so the original file is never rewritten and each usage
    of the same photo edits independently. The source dimensions record which
    coordinate space the state refers to.
    """

    source_width: int = Field(gt=0)
    source_height: int = Field(gt=0)
    # Visible window of the original image; clamped into the source bounds.
    crop: ImageEditRect
    # Arbitrary image rotation in degrees, wrapped into (-180, 180].
    rotation: float = 0.0
    # Content scale. It is kept as the user set it, so rotating can leave
    # transparent corners instead of forcing the image to cover the crop.
    scale: float = Field(gt=0, default=1.0)
    # Content mirroring on each axis, applied before the rotation.
    flip_x: bool = False
    flip_y: bool = False
    # Content translation in original image pixels.
    translate: ImageEditPoint = Field(default_factory=ImageEditPoint)
    annotations: list[ImageEditAnnotation] = Field(default_factory=list[ImageEditAnnotation])


class InspectionFigureUsage(BaseModel):
    """One ordered image position inside a report figure group (ticket 17).

    The position keeps the stable material id it points at plus its own
    stable usage id, so one photo can back several independent positions
    and a material record can list every position that still uses it.
    The optional edit state is per usage: the same photo edited in two
    positions keeps two independent states (ticket 18).
    """

    usage_id: str
    material_id: str
    # Omitted from responses while empty so plain figure usage payloads keep
    # their ticket-17 shape.
    edit: ImageEditState | None = Field(default=None, exclude_if=lambda value: value is None)


class InspectionFigureGroup(BaseModel):
    """One report figure group held by an operation node.

    The list order of a node's groups and of a group's usages is the saved
    display order; the caption is shared by every image of the group.
    """

    group_id: str
    layout: FigureLayout = "single"
    caption: str = ""
    usages: list[InspectionFigureUsage] = Field(default_factory=list[InspectionFigureUsage])


class InspectionCanvasNode(BaseModel):
    """One node inside the shared-step chain or a scenario decision tree."""

    node_id: str
    kind: NodeKind
    text: str = ""
    # Required for result nodes, forbidden elsewhere.
    result_type: ResultType | None = None
    # Decision nodes only: single-line question plus stable-id single-choice
    # options. Questions and options never carry field references. The question
    # uses default_factory so the OpenAPI field stays optional for clients.
    question: str = Field(default_factory=str)
    options: list[InspectionDecisionOption] = Field(default_factory=list[InspectionDecisionOption])
    # Operation nodes only: zero or more report figure groups (ticket 17).
    figure_groups: list[InspectionFigureGroup] = Field(default_factory=list[InspectionFigureGroup])
    # Optional saved width for every node kind. `None` means the kind's default
    # width; operation, result, shared-step and decision nodes share the
    # 200-480 resizable range (figure-group-display ticket 01).
    width: StrictInt | None = None
    position: CanvasPosition | None = None


class InspectionConnection(BaseModel):
    """One manual in-scenario connection between two decision tree nodes."""

    connection_id: str
    source_node_id: str
    target_node_id: str
    source_handle: HandleSide = "right"
    target_handle: HandleSide = "left"
    # Set only when the source is a decision node: which option owns this branch.
    source_option_id: str | None = None


class InspectionFieldDefinition(BaseModel):
    """One named project field with a backend-minted stable id.

    Test-item common fields live on the test item entry; scenario fields live
    inside their scenario. Display names may change, the id never does.
    """

    field_id: str
    name: str = ""


class InspectionScenario(BaseModel):
    """One scenario frame of an inspection target work."""

    scenario_id: str
    name: str = ""
    # Scenario-scoped field definitions and this work's values for them.
    fields: dict[str, InspectionFieldDefinition] = Field(
        default_factory=dict[str, InspectionFieldDefinition]
    )
    field_values: dict[str, str] = Field(default_factory=dict[str, str])
    # Moved out of the current inspection: everything is kept, only excluded
    # from progress and validation until restored.
    excluded: bool = False
    nodes: list[InspectionCanvasNode] = Field(default_factory=list[InspectionCanvasNode])
    connections: list[InspectionConnection] = Field(default_factory=list[InspectionConnection])
    # Saved decision answers: decision node id -> chosen option id.
    answers: dict[str, str] = Field(default_factory=dict[str, str])


class InspectionPeriod(BaseModel):
    """One whole-hour Asia/Taipei period; both ends share presence or absence."""

    start: str | None = None
    end: str | None = None


class InspectionWorkData(BaseModel):
    """One inspection target work inside a single test item."""

    work_id: str
    target: WorkTarget
    status: WorkStatus = "not_started"
    revision: int = 0
    note: str = ""
    # None inherits the project default period; an object is the work's own
    # override (both ends present, or both absent when frozen empty).
    period: InspectionPeriod | None = None
    common_steps: list[InspectionCanvasNode] = Field(default_factory=list[InspectionCanvasNode])
    scenarios: list[InspectionScenario] = Field(default_factory=list[InspectionScenario])
    tools_state: WorkToolState = "unconfirmed"
    tool_ids: list[str] = Field(default_factory=list[str])
    # One value per common field for this inspection target work only.
    common_field_values: dict[str, str] = Field(default_factory=dict[str, str])
    # Bound test-item conditions: criterion index as decimal string -> checked.
    # Kept per target work and retained verbatim while the work is marked
    # not applicable; nothing ever clears it automatically (ticket 20).
    condition_values: dict[str, bool] = Field(default_factory=dict[str, bool])
    # Independent working-time choice, never derived from the conditions.
    not_applicable: bool = False
    # Completion metadata (ticket 22): the formal judgment and the moment the
    # completion command locked the work. Both are written only by that
    # command and cleared again when the work is reopened.
    formal_result: ResultType | None = None
    completed_at: str | None = None


class InspectionTestItemWork(BaseModel):
    """Inspection works of one test item plus the currently enabled mode."""

    mode: InspectionMode | None = None
    works: dict[WorkTarget, InspectionWorkData] = Field(
        default_factory=dict[WorkTarget, InspectionWorkData]
    )
    # One shared definition set per test item; each work keeps its own values.
    common_fields: dict[str, InspectionFieldDefinition] = Field(
        default_factory=dict[str, InspectionFieldDefinition]
    )


class MaterialRecordData(BaseModel):
    """Stored metadata for one material of a single target work."""

    material_id: str
    serial: int
    description: str = ""
    display_name: str
    original_filename: str
    stored_filename: str
    relative_path: str
    size_bytes: int
    content_type: str
    presence: MaterialPresence = "normal"
    usage_ids: list[str] = Field(default_factory=list)


class MaterialTrashRecord(BaseModel):
    """Recycled metadata of one material deleted from a single target area.

    The metadata keeps the original display name, original filename, deletion
    time, and original location even when the physical file was renamed to
    avoid a collision inside the trash folder.
    """

    material_id: str
    kind: MaterialKind
    serial: int
    description: str = ""
    display_name: str
    original_filename: str
    stored_filename: str
    relative_path: str
    original_relative_path: str
    size_bytes: int
    content_type: str
    presence: MaterialPresence = "normal"
    deleted_date: str
    deleted_at: str


class TargetMaterials(BaseModel):
    """Photo area and file room of one test item and inspection target."""

    photos: dict[str, MaterialRecordData] = Field(default_factory=dict)
    files: dict[str, MaterialRecordData] = Field(default_factory=dict)
    trash: dict[str, MaterialTrashRecord] = Field(default_factory=dict)


class InspectionWorkDocument(BaseModel):
    """Inspection work section stored inside project.json."""

    test_items: dict[str, InspectionTestItemWork] = Field(default_factory=dict)
    materials: dict[str, dict[WorkTarget, TargetMaterials]] = Field(default_factory=dict)


class InspectionWorkSummary(BaseModel):
    target: WorkTarget
    work_id: str
    status: WorkStatus
    revision: int
    is_active: bool


class InspectionTestItemNav(BaseModel):
    test_item_id: str
    name: str
    targets: list[StandardTarget]
    mode: InspectionMode | None = None
    works: list[InspectionWorkSummary]


class InspectionChapterNav(BaseModel):
    chapter_id: str
    name: str
    test_items: list[InspectionTestItemNav]


class InspectionTargetProgress(BaseModel):
    """Raw overview counts of one inspection target (ticket 23).

    A joint UAV_GCS work contributes to both UAV and GCS; no percentage
    field exists, so nothing here can drift from the stored statuses.
    """

    target: WorkTarget
    completed: int
    total: int
    in_progress: int


class InspectionChapterProgress(BaseModel):
    """Raw overview counts of one in-scope chapter, measured per test item.

    A test item counts once no matter how many of its works are active;
    its status is derived from the currently enabled works.
    """

    chapter_id: str
    name: str
    completed: int
    total: int
    in_progress: int


class InspectionProgressOverview(BaseModel):
    """Project overview projection: raw counts only, never a percentage."""

    targets: list[InspectionTargetProgress]
    chapters: list[InspectionChapterProgress]


class InspectionWorkspaceResponse(BaseModel):
    project_id: str
    standard_version_id: str
    chapter_ids: list[str]
    chapters: list[InspectionChapterNav]
    # Live overview projection (ticket 23): counts recomputed on every read.
    progress: InspectionProgressOverview


class InspectionWorkResponse(BaseModel):
    project_id: str
    chapter_id: str
    test_item_id: str
    target: WorkTarget
    work_id: str
    status: WorkStatus
    revision: int
    note: str
    # The work's own override (None inherits the project default period).
    period: InspectionPeriod | None = None
    # Resolved period: override when present, otherwise the project default.
    effective_period: InspectionPeriod | None = None
    common_steps: list[InspectionCanvasNode] = Field(default_factory=list[InspectionCanvasNode])
    scenarios: list[InspectionScenario] = Field(default_factory=list[InspectionScenario])
    tools_state: WorkToolState = "unconfirmed"
    tool_ids: list[str] = Field(default_factory=list[str])
    common_field_values: dict[str, str] = Field(default_factory=dict[str, str])
    common_field_values: dict[str, str] = Field(default_factory=dict[str, str])
    # Live projection: group id -> sequential figure number of non-empty
    # groups along shared steps and each scenario's effective path.
    figure_numbers: dict[str, str] = Field(default_factory=dict[str, str])
    # Judgment inputs projected from the bound standard test item (ticket 20).
    criteria: list[str] = Field(default_factory=list[str])
    criteria_logic: CriterionLogic = "AND"
    condition_values: dict[str, bool] = Field(default_factory=dict[str, bool])
    not_applicable: bool = False
    # Live AND/OR working result; the formal result is saved on completion.
    working_result: ResultType = "fail"
    # Formal judgment and completion time saved by the completion command.
    formal_result: ResultType | None = None
    completed_at: str | None = None


class InspectionWorkSaveRequest(BaseModel):
    """Full edit snapshot of one work, guarded by the expected revision."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    note: str = ""
    # Omitted keeps the stored override; null clears it back to inheriting.
    period: InspectionPeriod | None = None
    # Omitted structure keeps the stored canvas; provided structure replaces it.
    common_steps: list[InspectionCanvasNode] | None = None
    scenarios: list[InspectionScenario] | None = None
    tools_state: WorkToolState = "unconfirmed"
    tool_ids: list[str] = Field(default_factory=list[str])
    # Omitted values keep the stored values of this work.
    common_field_values: dict[str, str] | None = None
    # Full replacement of the saved checkbox state, like tools_state.
    condition_values: dict[str, bool] = Field(default_factory=dict[str, bool])
    not_applicable: bool = False


class InspectionModeSwitchRequest(BaseModel):
    """Dedicated command to switch the enabled inspection mode of one test item."""

    path: str
    test_item_id: str
    mode: InspectionMode


class InspectionStructureCopyRequest(BaseModel):
    """Dedicated command copying flow structure between two works (ticket 21).

    Both ends are named explicitly, so the backend never guesses a source and
    never merges the two split works: only joint to a single target or a
    single target to joint is a legal direction.
    """

    path: str
    test_item_id: str
    source_target: WorkTarget
    destination_target: WorkTarget
    # A destination that already holds content is only replaced by an
    # explicitly confirmed complete overwrite.
    overwrite: bool = False


class InspectionStructureCopyImpact(BaseModel):
    """What a complete overwrite would clear on the destination (ticket 21).

    The confirmation dialog lists these counts before a destination that
    already holds content may be replaced. Physical materials are never
    touched; only their usage links disappear with the old structure.
    """

    source_target: WorkTarget
    destination_target: WorkTarget
    destination_status: WorkStatus
    common_step_count: int
    scenario_count: int
    node_count: int
    connection_count: int
    field_value_count: int
    tool_count: int
    tools_state: WorkToolState
    answer_count: int
    result_count: int
    condition_count: int
    figure_usage_count: int
    empty: bool


class InspectionCanvasCommandRequest(BaseModel):
    """Command that appends canvas elements whose stable IDs the backend mints.

    `scenario_id` is only used by the scenario entry-step command.
    """

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str | None = None


class InspectionScenarioCommandRequest(BaseModel):
    """Address one scenario of one work for a lifecycle command (ticket 10)."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str


class InspectionScenarioOrderRequest(BaseModel):
    """New order of every currently participating scenario (ticket 10).

    The list must be a permutation of the participating scenario ids; moved-out
    scenarios keep their stored slots and are not named here.
    """

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_ids: list[str]


class InspectionScenarioDeleteRequest(BaseModel):
    """Permanently delete one scenario; data-bearing content needs confirmation."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    confirm: bool = False


class ScenarioMaterialUsage(BaseModel):
    """One target material still referenced from the addressed scenario."""

    material_id: str
    display_name: str
    usage_count: int


class ScenarioDeleteImpact(BaseModel):
    """Data affected by permanently deleting one scenario (ticket 10).

    The counts cover every category the confirmation dialog lists. Field
    values, decision answers and report figure groups get their storage from
    their own tickets; deletion always removes the whole scenario, so those
    categories leave together with it.
    """

    scenario_id: str
    name: str
    node_count: int
    connection_count: int
    field_value_count: int
    answer_count: int
    result_count: int
    figure_group_count: int
    material_usages: list[ScenarioMaterialUsage] = Field(
        default_factory=list[ScenarioMaterialUsage]
    )
    # No nodes, no connections and no material references: deletable directly.
    empty: bool


class InspectionScenarioNodeRequest(BaseModel):
    """Create one operation or result node wired to an existing source node.

    Without a successor the new node is appended and connected; with a
    successor an operation node is inserted and the original connection is
    rewired through it.
    """

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    source_node_id: str
    kind: ScenarioNodeKind = "operation"
    result_type: ResultType | None = None
    # Required when the source is a decision node: which option starts the branch.
    source_option_id: str | None = None
    source_handle: HandleSide = "right"
    target_handle: HandleSide = "left"


class InspectionScenarioNodeDeleteRequest(BaseModel):
    """Delete one scenario node; a middle operation node may auto-rewire."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    node_id: str


class InspectionScenarioConnectionRequest(BaseModel):
    """Create (no connection_id) or reconnect (connection_id set) one link."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    source_node_id: str
    target_node_id: str
    connection_id: str | None = None
    source_option_id: str | None = None
    source_handle: HandleSide = "right"
    target_handle: HandleSide = "left"


class InspectionScenarioOptionRequest(BaseModel):
    """Address one decision node for an option structure command (ticket 07)."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    node_id: str


class InspectionScenarioOptionDeleteRequest(InspectionScenarioOptionRequest):
    """Remove one option, its branch link, and the answer that chose it."""

    option_id: str


class InspectionAnswerRequest(BaseModel):
    """Persist one single-choice answer of a decision node (ticket 07).

    The active path only changes after this command succeeds, so a failure
    leaves the stored answer and the drawn path untouched.
    """

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    node_id: str
    option_id: str


class InspectionScenarioConnectionDeleteRequest(BaseModel):
    """Delete one connection without touching either endpoint node."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    connection_id: str


MaterialDerivedStatus = Literal["processing", "ready", "failed"]


class InspectionMaterialRecord(BaseModel):
    """One material of the current test item and inspection target."""

    material_id: str
    kind: MaterialKind
    serial: int
    display_name: str
    description: str
    original_filename: str
    size_bytes: int
    content_type: str
    presence: MaterialPresence
    used: bool
    # Changes only when the stored file changes, so versioned content URLs stay
    # stable across reloads and unrelated edits. A missing file has no version.
    content_version: str | None = None
    # Photos only: whether the browser-facing copies are still being generated
    # ("processing"), usable ("ready"), or could not be built ("failed"). The
    # original file is committed and readable in every case.
    derived_status: MaterialDerivedStatus | None = None


class InspectionMaterialListResponse(BaseModel):
    project_id: str
    test_item_id: str
    target: WorkTarget
    photos: list[InspectionMaterialRecord]
    files: list[InspectionMaterialRecord]


class InspectionMaterialDescriptionRequest(BaseModel):
    path: str
    test_item_id: str
    target: WorkTarget
    material_id: str
    description: str


class InspectionMaterialTargetRequest(BaseModel):
    """Address one target material area without naming a single material."""

    path: str
    test_item_id: str
    target: WorkTarget


class InspectionMaterialConfirmMissingRequest(InspectionMaterialTargetRequest):
    material_id: str


class InspectionMaterialDeleteRequest(InspectionMaterialTargetRequest):
    """Move one unreferenced material of the addressed target into its trash."""

    material_id: str


class InspectionMaterialRestoreRequest(InspectionMaterialTargetRequest):
    """Return one trashed material to the photo area or file room it came from."""

    material_id: str


class InspectionMaterialPurgeRequest(InspectionMaterialTargetRequest):
    """Permanently delete one trashed material; confirmation is mandatory."""

    material_id: str
    confirm: bool = False


class InspectionMaterialCopyRequest(BaseModel):
    """Explicit cross-target copy: the destination gets an independent material."""

    path: str
    test_item_id: str
    source_target: WorkTarget
    destination_target: WorkTarget
    material_id: str


class InspectionMaterialTrashListResponse(BaseModel):
    project_id: str
    test_item_id: str
    target: WorkTarget
    items: list[MaterialTrashRecord] = Field(default_factory=list[MaterialTrashRecord])


FlowProblemType = Literal[
    "scenario_entry_missing",
    "operation_blank",
    "result_missing",
    "result_unreachable",
    "connection_cycle",
    "connection_cross_scenario",
    "connection_endpoint_invalid",
    "connection_duplicate_successor",
    "decision_question_blank",
    "decision_option_count",
    "decision_option_blank",
    "decision_option_duplicate",
]
FlowProblemElementKind = Literal["scenario", "node", "connection"]


class FlowProblem(BaseModel):
    """One flow problem of an inspection work with stable locating data (ticket 08).

    `message_key` names an i18n resource; `scenario_id` is the owning
    participating scenario (null for shared steps); `element_kind` plus
    `element_ids` locate the canvas element without parsing message text.
    """

    problem_type: FlowProblemType
    message_key: str
    params: dict[str, str] = Field(default_factory=dict[str, str])
    scenario_id: str | None = None
    element_kind: FlowProblemElementKind
    element_ids: list[str] = Field(default_factory=list[str])


class InspectionFlowProblemsResponse(BaseModel):
    """Structured flow problem list of one work; the completion authority (ticket 08)."""

    project_id: str
    chapter_id: str
    test_item_id: str
    target: WorkTarget
    work_id: str
    revision: int
    problems: list[FlowProblem] = Field(default_factory=list[FlowProblem])
    count: int = 0


CompletionProblemType = Literal[
    # Structural flow problems are part of the completion set as well.
    "scenario_entry_missing",
    "operation_blank",
    "result_missing",
    "result_unreachable",
    "connection_cycle",
    "connection_cross_scenario",
    "connection_endpoint_invalid",
    "connection_duplicate_successor",
    "decision_question_blank",
    "decision_option_count",
    "decision_option_blank",
    "decision_option_duplicate",
    # Completion-specific gaps (ticket 22).
    "scenario_missing",
    "scenario_name_blank",
    "scenario_name_duplicate",
    "active_path_incomplete",
    "result_description_blank",
    "field_value_missing",
    "tools_unconfirmed",
    "period_missing",
    "period_invalid",
    "figure_caption_required",
    "figure_reference_unresolved",
    "judgment_na_scenario_required",
    "judgment_na_path_incomplete",
    "judgment_na_result_pass",
    "judgment_na_result_fail",
    "judgment_na_result_blank",
    "judgment_single_mismatch",
]
CompletionProblemElementKind = Literal[
    "scenario",
    "node",
    "connection",
    "figure_group",
    "field",
    "work",
]


class CompletionProblem(BaseModel):
    """One completion gap with stable locating data (ticket 22).

    Same shape as `FlowProblem` plus the wider element kinds the completion
    rules need: `figure_group`, `field` and `work` sections. `message_key`
    names an i18n resource, `scenario_id` is the owning participating
    scenario (null for work-level or shared-step problems), and
    `element_kind` plus `element_ids` locate the element without parsing
    the message text.
    """

    problem_type: CompletionProblemType
    message_key: str
    params: dict[str, str] = Field(default_factory=dict[str, str])
    scenario_id: str | None = None
    element_kind: CompletionProblemElementKind
    element_ids: list[str] = Field(default_factory=list[str])


class InspectionStatusCommandRequest(BaseModel):
    """Address one work for the explicit complete or reopen command (ticket 22)."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int


class InspectionCompletionBlocked(ApiError):
    """422 body of the completion command: the whole gap set at once."""

    problems: list[CompletionProblem] = Field(default_factory=list[CompletionProblem])


class BlockingUpload(BaseModel):
    """One unfinished upload fixed to the work a completion command addressed."""

    upload_id: str
    original_filename: str
    status: str
    source: str


class InspectionUploadsBlocked(ApiError):
    """409 body of the completion command: unfinished uploads of this work."""

    jobs: list[BlockingUpload] = Field(default_factory=list[BlockingUpload])


class InspectionFieldCreateRequest(BaseModel):
    """Create one test-item common field definition (ticket 11)."""

    path: str
    test_item_id: str
    target: WorkTarget
    name: str = ""


class InspectionFieldUpdateRequest(BaseModel):
    """Rename one test-item common field; the stable id never changes."""

    path: str
    test_item_id: str
    target: WorkTarget
    field_id: str
    name: str = ""


class InspectionFieldDeleteRequest(BaseModel):
    """Delete one unreferenced common field; a non-empty value needs confirm."""

    path: str
    test_item_id: str
    target: WorkTarget
    field_id: str
    confirm: bool = False


class InspectionFieldReference(BaseModel):
    """One text location whose structured token points at a field."""

    work_target: WorkTarget
    scenario_id: str | None = None
    scenario_name: str = ""
    node_id: str
    node_kind: Literal["common_step", "operation", "result"]
    node_index: int = 0


class InspectionFieldView(BaseModel):
    """Definition, the addressed work's value, and every reference location."""

    field_id: str
    name: str = ""
    value: str = ""
    references: list[InspectionFieldReference] = Field(
        default_factory=list[InspectionFieldReference]
    )


class InspectionScenarioFieldView(BaseModel):
    scenario_id: str
    scenario_name: str = ""
    fields: list[InspectionFieldView] = Field(default_factory=list[InspectionFieldView])


class InspectionFieldsResponse(BaseModel):
    """Field management panel read model for one test item and work."""

    project_id: str
    test_item_id: str
    target: WorkTarget
    revision: int
    common_fields: list[InspectionFieldView] = Field(default_factory=list[InspectionFieldView])
    scenario_fields: list[InspectionScenarioFieldView] = Field(
        default_factory=list[InspectionScenarioFieldView]
    )


class InspectionScenarioFieldCreateRequest(BaseModel):
    """Create one scenario-scoped field inside the addressed scenario."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    name: str = ""


class InspectionScenarioFieldUpdateRequest(InspectionScenarioFieldCreateRequest):
    """Rename one scenario-scoped field; the stable id never changes."""

    field_id: str


class InspectionScenarioFieldDeleteRequest(BaseModel):
    """Delete one unreferenced scenario field; a non-empty value needs confirm."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    field_id: str
    confirm: bool = False


class InspectionFigureNodeAddress(BaseModel):
    """Address one operation node of one work for a figure command.

    `scenario_id` absent addresses a shared step; set, it addresses a node
    of that scenario. The backend mints every figure group and usage id.
    """

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str | None = None
    node_id: str


class InspectionFigureGroupCreateRequest(InspectionFigureNodeAddress):
    """Append one empty report figure group to the addressed operation node."""


class InspectionFigureGroupDeleteRequest(InspectionFigureNodeAddress):
    """Delete one figure group; a group still referenced by text is refused."""

    group_id: str


class InspectionFigureUsageCreateRequest(InspectionFigureNodeAddress):
    """Link one photo of the target's photo area into the addressed group."""

    group_id: str
    material_id: str


class InspectionFigureUsageDeleteRequest(BaseModel):
    """Unlink one usage position; the original photo material stays untouched."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    usage_id: str
