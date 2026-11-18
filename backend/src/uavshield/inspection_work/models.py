"""Contract models for the formal inspection work domain."""

from typing import Literal

from pydantic import BaseModel, Field

StandardTarget = Literal["UAV", "GCS"]
WorkTarget = Literal["UAV", "GCS", "UAV_GCS"]
WorkStatus = Literal["not_started", "in_progress", "completed"]
InspectionMode = Literal["separate", "joint"]
NodeKind = Literal["operation", "decision", "result"]
ScenarioNodeKind = Literal["operation", "result"]
ResultType = Literal["pass", "fail", "not_applicable"]
HandleSide = Literal["top", "bottom", "left", "right"]
WorkToolState = Literal["unconfirmed", "using", "na"]
MaterialKind = Literal["photo", "file"]
MaterialPresence = Literal["normal", "missing", "missing_confirmed"]

MAX_NOTE_LENGTH = 500
MAX_MATERIAL_DESCRIPTION_LENGTH = 100
MAX_FIELD_NAME_LENGTH = 100
HANDLE_SIDES: tuple[HandleSide, ...] = ("top", "bottom", "left", "right")


class CanvasPosition(BaseModel):
    """Saved canvas position; layout only, scenario-relative for inner nodes."""

    x: float
    y: float


class InspectionCanvasNode(BaseModel):
    """One node inside the shared-step chain or a scenario decision tree."""

    node_id: str
    kind: NodeKind
    text: str = ""
    # Required for result nodes, forbidden elsewhere.
    result_type: ResultType | None = None
    position: CanvasPosition | None = None


class InspectionConnection(BaseModel):
    """One manual in-scenario connection between two decision tree nodes."""

    connection_id: str
    source_node_id: str
    target_node_id: str
    source_handle: HandleSide = "right"
    target_handle: HandleSide = "left"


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
    nodes: list[InspectionCanvasNode] = Field(default_factory=list[InspectionCanvasNode])
    connections: list[InspectionConnection] = Field(default_factory=list[InspectionConnection])


class InspectionWorkData(BaseModel):
    """One inspection target work inside a single test item."""

    work_id: str
    target: WorkTarget
    status: WorkStatus = "not_started"
    revision: int = 0
    note: str = ""
    common_steps: list[InspectionCanvasNode] = Field(default_factory=list[InspectionCanvasNode])
    scenarios: list[InspectionScenario] = Field(default_factory=list[InspectionScenario])
    tools_state: WorkToolState = "unconfirmed"
    tool_ids: list[str] = Field(default_factory=list[str])
    # One value per common field for this inspection target work only.
    common_field_values: dict[str, str] = Field(default_factory=dict[str, str])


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


class InspectionWorkspaceResponse(BaseModel):
    project_id: str
    standard_version_id: str
    chapter_ids: list[str]
    chapters: list[InspectionChapterNav]


class InspectionWorkResponse(BaseModel):
    project_id: str
    chapter_id: str
    test_item_id: str
    target: WorkTarget
    work_id: str
    status: WorkStatus
    revision: int
    note: str
    common_steps: list[InspectionCanvasNode] = Field(default_factory=list[InspectionCanvasNode])
    scenarios: list[InspectionScenario] = Field(default_factory=list[InspectionScenario])
    tools_state: WorkToolState = "unconfirmed"
    tool_ids: list[str] = Field(default_factory=list[str])
    common_field_values: dict[str, str] = Field(default_factory=dict[str, str])


class InspectionWorkSaveRequest(BaseModel):
    """Full edit snapshot of one work, guarded by the expected revision."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    note: str = ""
    # Omitted structure keeps the stored canvas; provided structure replaces it.
    common_steps: list[InspectionCanvasNode] | None = None
    scenarios: list[InspectionScenario] | None = None
    tools_state: WorkToolState = "unconfirmed"
    tool_ids: list[str] = Field(default_factory=list[str])
    # Omitted values keep the stored values of this work.
    common_field_values: dict[str, str] | None = None


class InspectionModeSwitchRequest(BaseModel):
    """Dedicated command to switch the enabled inspection mode of one test item."""

    path: str
    test_item_id: str
    mode: InspectionMode


class InspectionCanvasCommandRequest(BaseModel):
    """Command that appends canvas elements whose stable IDs the backend mints.

    `scenario_id` is only used by the scenario entry-step command.
    """

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str | None = None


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
    source_handle: HandleSide = "right"
    target_handle: HandleSide = "left"


class InspectionScenarioConnectionDeleteRequest(BaseModel):
    """Delete one connection without touching either endpoint node."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    scenario_id: str
    connection_id: str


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
