import type {
  InspectionCanvasNode,
  InspectionConnection,
  InspectionFieldDefinition,
  InspectionHandleSide,
  InspectionScenario,
} from "../api/inspectionWork";

/** Pure layout for the formal inspection work canvas (tickets 05, 06 and 07).

  Positions are derived from the saved structure only: the system start point and
  final result sit at the edges, shared steps form one linear row, and scenario
  frames stack vertically between them with a uniform width. Scenario frames
  grow to contain their nodes; inner nodes use their saved position when present
  and otherwise follow their order from left to right. Decision nodes grow with
  their option count so the frame never clips a branch row.

  Frame bounds prefer real measurements over the estimated constants: the caller
  passes React Flow's measured node sizes (`nodeSizes`) and the absolute
  positions of an in-progress drag (`dragPositions`), so a frame covers its
  content while it is being dragged instead of snapping only after drop.
  The bounds follow the current content in both directions: dragging a node back
  inside, deleting it or shrinking it shrinks the frame in the same pass.
*/

export type WorkStructure = {
  common_steps: InspectionCanvasNode[];
  scenarios: CanvasScenario[];
};

/** One scenario frame with its node list, connections and answers always present.

  `excluded` marks a scenario moved out of the current inspection: it keeps
  its stored data and its slot in the scenario array but is not rendered.
  */
export type CanvasScenario = {
  scenario_id: string;
  name: string;
  fields: Record<string, InspectionFieldDefinition>;
  field_values: Record<string, string>;
  excluded: boolean;
  nodes: InspectionCanvasNode[];
  connections: InspectionConnection[];
  answers: Record<string, string>;
};

/** Normalize an API payload into the fully-required canvas structure. */
export function normalizeWorkStructure(raw: {
  common_steps?: InspectionCanvasNode[] | null;
  scenarios?: InspectionScenario[] | null;
}): WorkStructure {
  return {
    common_steps: raw.common_steps ?? [],
    scenarios: (raw.scenarios ?? []).map((scenario) => ({
      scenario_id: scenario.scenario_id,
      name: scenario.name,
      fields: scenario.fields ?? {},
      field_values: scenario.field_values ?? {},
      excluded: scenario.excluded ?? false,
      nodes: scenario.nodes ?? [],
      connections: scenario.connections ?? [],
      answers: scenario.answers ?? {},
    })),
  };
}

/** Scenarios currently participating in the inspection, in display order. */
export function participatingScenarios(scenarios: CanvasScenario[]): CanvasScenario[] {
  return scenarios.filter((scenario) => !scenario.excluded);
}

/** Participating order after a title-bar drag of one scenario frame.

  Frames stack vertically in one column, so the dropped vertical center picks
  the slot: every visible frame whose center sits above the dropped center
  keeps its place before the dragged scenario. Moved-out scenarios are not
  part of the order.
  */
export function scenarioOrderAfterDrag(
  scenarios: CanvasScenario[],
  layout: CanvasLayout,
  draggedId: string,
  dropped: CanvasPoint,
): string[] {
  const visible = participatingScenarios(scenarios);
  const centerOf = (entry: CanvasScenario): number => {
    const origin = layout.scenarios[entry.scenario_id];
    const size = layout.scenarioSizes[entry.scenario_id];
    return (origin?.y ?? 0) + (size?.height ?? CANVAS_LAYOUT.scenario.height) / 2;
  };
  const dragged = visible.find((entry) => entry.scenario_id === draggedId);
  if (dragged === undefined) {
    return visible.map((entry) => entry.scenario_id);
  }
  const droppedCenter =
    dropped.y + (layout.scenarioSizes[draggedId]?.height ?? CANVAS_LAYOUT.scenario.height) / 2;
  const others = visible.filter((entry) => entry.scenario_id !== draggedId);
  const before = others.filter((entry) => centerOf(entry) < droppedCenter);
  const after = others.filter((entry) => centerOf(entry) >= droppedCenter);
  return [
    ...before.map((entry) => entry.scenario_id),
    draggedId,
    ...after.map((entry) => entry.scenario_id),
  ];
}

export type CanvasPoint = { x: number; y: number };

export type CanvasSize = { width: number; height: number };

/** Inputs beyond the saved structure that refine frame bounds (ticket 27).

  `nodeSizes` carries React Flow's measured node sizes so frames size themselves
  from real content instead of the estimated constants; `dragPositions` carries
  the absolute positions of an in-progress drag so a frame already covers its
  content while it is being dragged, not only after the drop. Frame sizes are
  derived from the current content only: moving content back inside or deleting
  it shrinks the frame in the same pass.
  */
export type CanvasLayoutOptions = {
  nodeSizes?: Record<string, CanvasSize>;
  dragPositions?: Record<string, CanvasPoint>;
};

export const CANVAS_LAYOUT = {
  start: { width: 140, height: 56 },
  step: { width: 200, height: 150 },
  stepGap: 64,
  addEntry: { width: 160, height: 44 },
  scenario: { width: 480, height: 220 },
  scenarioGap: 48,
  scenarioHeader: 48,
  scenarioPadding: 16,
  columnGap: 96,
  operation: { width: 200, height: 132 },
  result: { width: 200, height: 140 },
  decision: { width: 260, height: 104 },
  decisionOptionRow: 44,
  decisionFooter: 64,
  nodeGap: 48,
  final: { width: 160, height: 96 },
  // Inner connection routing: smooth-step stubs leave each handle outwards,
  // and the closed arrow marker sits at the target. Both are added to the
  // content bounds so a frame covers the drawn line and arrow, not just nodes.
  edgeRouteOffset: 20,
  edgeArrowAllowance: 12,
  // Report figure blocks inside an operation node or shared step (ticket 17).
  figureGroupHeader: 26,
  figureThumbnailRow: 60,
  figureGroupCaption: 30,
  figureGroupHint: 20,
  figureGroupGap: 6,
} as const;

export const SYSTEM_START_ID = "system-start";
export const SYSTEM_FINAL_ID = "system-final";
export const ADD_COMMON_STEP_ID = "system-add-common-step";

/** Extra height one node gains from its report figure groups.

  Every group contributes a header row, one thumbnail row per layout line
  (an empty group still reserves its drop row), a caption row and the drop
  hint, so the node box grows exactly with the blocks it must contain.
*/
export function figureBlockHeight(node: InspectionCanvasNode): number {
  const groups = node.figure_groups ?? [];
  if (groups.length === 0) {
    return 0;
  }
  let height = 0;
  for (const group of groups) {
    const columns = group.layout === "double" ? 2 : 1;
    const slots = Math.max(1, (group.usages ?? []).length);
    const rows = Math.ceil(slots / columns);
    height +=
      CANVAS_LAYOUT.figureGroupHeader +
      rows * CANVAS_LAYOUT.figureThumbnailRow +
      CANVAS_LAYOUT.figureGroupCaption +
      CANVAS_LAYOUT.figureGroupHint +
      CANVAS_LAYOUT.figureGroupGap;
  }
  return height + CANVAS_LAYOUT.figureGroupGap;
}

/** Fixed size used by layout math for one inner node of the given kind. */
export function nodeSize(
  kind: InspectionCanvasNode["kind"],
  optionCount = 0,
  figureHeight = 0,
): CanvasSize {
  if (kind === "result") {
    return CANVAS_LAYOUT.result;
  }
  if (kind === "decision") {
    return {
      width: CANVAS_LAYOUT.decision.width,
      height:
        CANVAS_LAYOUT.decision.height +
        optionCount * CANVAS_LAYOUT.decisionOptionRow +
        CANVAS_LAYOUT.decisionFooter,
    };
  }
  const base = CANVAS_LAYOUT.operation;
  return { width: base.width, height: base.height + figureHeight };
}

/** Default in-frame position for a node without a saved position. */
export function defaultNodePosition(index: number): CanvasPoint {
  return {
    x:
      CANVAS_LAYOUT.scenarioPadding +
      index * (CANVAS_LAYOUT.operation.width + CANVAS_LAYOUT.nodeGap),
    y: CANVAS_LAYOUT.scenarioHeader + CANVAS_LAYOUT.scenarioPadding,
  };
}

/** Saved position relative to the scenario frame, or the ordered default. */
export function innerNodePosition(
  nodes: InspectionCanvasNode[],
  nodeId: string,
): { point: CanvasPoint; index: number } {
  const index = nodes.findIndex((node) => node.node_id === nodeId);
  const node = nodes[index];
  if (node === undefined) {
    return { point: { x: 0, y: 0 }, index: 0 };
  }
  const stored = node.position;
  return {
    point:
      stored === null || stored === undefined
        ? defaultNodePosition(index)
        : { x: stored.x, y: stored.y },
    index: index < 0 ? 0 : index,
  };
}

export type CanvasLayout = {
  start: CanvasPoint;
  addCommonStep: CanvasPoint;
  steps: Record<string, CanvasPoint>;
  scenarios: Record<string, CanvasPoint>;
  scenarioSizes: Record<string, CanvasSize>;
  operations: Record<string, CanvasPoint>;
  final: CanvasPoint;
};

/** One frame's size: the minimum frame size, or the content extent plus the
  fixed padding, whichever is larger. Both width and height follow the current
  content in both directions — there is no retained historical lower bound. */
function frameSizeFor(contentRight: number, contentBottom: number): CanvasSize {
  return {
    width: Math.max(CANVAS_LAYOUT.scenario.width, contentRight + CANVAS_LAYOUT.scenarioPadding),
    height: Math.max(CANVAS_LAYOUT.scenario.height, contentBottom + CANVAS_LAYOUT.scenarioPadding),
  };
}

const HANDLE_SIDES: readonly InspectionHandleSide[] = ["top", "bottom", "left", "right"];

const HANDLE_OUTWARD: Record<InspectionHandleSide, CanvasPoint> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** Point on a node's border where a handle sits, in frame-relative coordinates. */
function handlePoint(
  position: CanvasPoint,
  size: CanvasSize,
  side: InspectionHandleSide,
): CanvasPoint {
  if (side === "top") {
    return { x: position.x + size.width / 2, y: position.y };
  }
  if (side === "bottom") {
    return { x: position.x + size.width / 2, y: position.y + size.height };
  }
  if (side === "left") {
    return { x: position.x, y: position.y + size.height / 2 };
  }
  return { x: position.x + size.width, y: position.y + size.height / 2 };
}

/** Deterministic geometric extent of one scenario's visible connections.

  Each connection is drawn from a source handle to a target handle with a
  smooth-step stub leaving each handle outwards; the closed arrow marker sits at
  the target. The extent therefore unions both handle points plus a stub of
  `edgeRouteOffset + edgeArrowAllowance` in the handle's outward direction. No
  SVG DOM is measured, so the result is testable and stable across renders.
  */
export function innerEdgeBounds(
  scenario: CanvasScenario,
  nodeLayout: Record<string, { position: CanvasPoint; size: CanvasSize }>,
): { right: number; bottom: number } {
  let right = 0;
  let bottom = 0;
  for (const connection of scenario.connections) {
    const source = nodeLayout[connection.source_node_id];
    const target = nodeLayout[connection.target_node_id];
    if (source === undefined || target === undefined) {
      continue;
    }
    const sourceSide: InspectionHandleSide =
      connection.source_option_id !== null && connection.source_option_id !== undefined
        ? "right"
        : connection.source_handle;
    const targetSide: InspectionHandleSide = connection.target_handle;
    if (!HANDLE_SIDES.includes(sourceSide) || !HANDLE_SIDES.includes(targetSide)) {
      continue;
    }
    const reach = CANVAS_LAYOUT.edgeRouteOffset + CANVAS_LAYOUT.edgeArrowAllowance;
    for (const [point, side] of [
      [handlePoint(source.position, source.size, sourceSide), sourceSide],
      [handlePoint(target.position, target.size, targetSide), targetSide],
    ] as const) {
      const outward = HANDLE_OUTWARD[side];
      right = Math.max(right, point.x + outward.x * reach);
      bottom = Math.max(bottom, point.y + outward.y * reach);
    }
  }
  return { right, bottom };
}

type ScenarioPlacement = {
  origin: CanvasPoint;
  size: CanvasSize;
  nodes: Record<string, CanvasPoint>;
};

/** Size one frame needs to contain its nodes, never smaller than the minimum.

  `origin` is the frame's slot position on the canvas. A node dragged inside
  this frame arrives as an absolute drag coordinate, so it is converted back to
  frame-relative coordinates against the frame it belongs to; a frame that is
  itself being dragged is referenced to its dragged position, which keeps its
  inner relative positions — and therefore its size — unchanged while moving.
  Node sizes come from the caller's measurements when available and fall back
  to the estimated constants only before React Flow has measured them.
  The size this pass computes is final: a node moved back inside the frame (or
  removed) shrinks the frame immediately.
  */
function placeScenario(
  scenario: CanvasScenario,
  origin: CanvasPoint,
  options: CanvasLayoutOptions,
): ScenarioPlacement {
  const nodes: Record<string, CanvasPoint> = {};
  const drag = options.dragPositions ?? {};
  const draggedFrame = drag[scenario.scenario_id];
  const reference = draggedFrame ?? origin;
  let contentRight = 0;
  let contentBottom = 0;
  const rects: Record<string, { position: CanvasPoint; size: CanvasSize }> = {};
  for (const node of scenario.nodes) {
    const dragged = drag[node.node_id];
    const point =
      dragged !== undefined
        ? { x: dragged.x - reference.x, y: dragged.y - reference.y }
        : innerNodePosition(scenario.nodes, node.node_id).point;
    nodes[node.node_id] = point;
    const size =
      options.nodeSizes?.[node.node_id] ??
      nodeSize(node.kind, node.options?.length ?? 0, figureBlockHeight(node));
    rects[node.node_id] = { position: point, size };
    contentRight = Math.max(contentRight, point.x + size.width);
    contentBottom = Math.max(contentBottom, point.y + size.height);
  }
  const edge = innerEdgeBounds(scenario, rects);
  contentRight = Math.max(contentRight, edge.right);
  contentBottom = Math.max(contentBottom, edge.bottom);
  return { origin, size: frameSizeFor(contentRight, contentBottom), nodes };
}

export function buildCanvasLayout(
  structure: WorkStructure,
  options: CanvasLayoutOptions = {},
): CanvasLayout {
  const { common_steps: steps } = structure;
  const scenarios = participatingScenarios(structure.scenarios);
  const stepX = (index: number): number =>
    CANVAS_LAYOUT.start.width +
    CANVAS_LAYOUT.columnGap +
    index * (CANVAS_LAYOUT.step.width + CANVAS_LAYOUT.stepGap);
  const flowEndX =
    steps.length > 0
      ? stepX(steps.length - 1) + CANVAS_LAYOUT.step.width
      : CANVAS_LAYOUT.start.width;
  const scenarioX =
    steps.length === 0
      ? flowEndX + CANVAS_LAYOUT.columnGap + CANVAS_LAYOUT.addEntry.width + CANVAS_LAYOUT.columnGap
      : flowEndX + CANVAS_LAYOUT.columnGap;

  // Origins are needed while sizing (a dragged node is measured against its
  // frame's origin) and they stack top-down as frames grow, so the frames are
  // placed in one ordered pass with a running stack offset.
  const placements: { origin: CanvasPoint; placement: ScenarioPlacement }[] = [];
  let stackY = 0;
  for (const scenario of scenarios) {
    const origin = { x: scenarioX, y: stackY };
    const placement = placeScenario(scenario, origin, options);
    placements.push({ origin, placement });
    stackY += placement.size.height + CANVAS_LAYOUT.scenarioGap;
  }

  let uniformWidth: number = CANVAS_LAYOUT.scenario.width;
  for (const { placement } of placements) {
    uniformWidth = Math.max(uniformWidth, placement.size.width);
  }

  const scenarioPositions: Record<string, CanvasPoint> = {};
  const scenarioSizes: Record<string, CanvasSize> = {};
  const operationPositions: Record<string, CanvasPoint> = {};
  placements.forEach(({ origin, placement }, index) => {
    const scenario = scenarios[index];
    if (scenario === undefined) {
      return;
    }
    scenarioPositions[scenario.scenario_id] = origin;
    scenarioSizes[scenario.scenario_id] = { width: uniformWidth, height: placement.size.height };
    for (const node of scenario.nodes) {
      const relative = placement.nodes[node.node_id] ?? { x: 0, y: 0 };
      operationPositions[node.node_id] = {
        x: origin.x + relative.x,
        y: origin.y + relative.y,
      };
    }
  });

  const finalX =
    scenarios.length > 0
      ? scenarioX + uniformWidth + CANVAS_LAYOUT.columnGap
      : flowEndX + CANVAS_LAYOUT.columnGap;
  const stackHeight = stackY > 0 ? stackY - CANVAS_LAYOUT.scenarioGap : 0;
  const centerY = stackHeight / 2;

  const stepPositions: Record<string, CanvasPoint> = {};
  steps.forEach((step, index) => {
    stepPositions[step.node_id] = {
      x: stepX(index),
      y: centerY - CANVAS_LAYOUT.step.height / 2,
    };
  });

  return {
    start: { x: 0, y: centerY - CANVAS_LAYOUT.start.height / 2 },
    addCommonStep: {
      x: CANVAS_LAYOUT.start.width + CANVAS_LAYOUT.columnGap,
      y: centerY - CANVAS_LAYOUT.addEntry.height / 2,
    },
    steps: stepPositions,
    scenarios: scenarioPositions,
    scenarioSizes,
    operations: operationPositions,
    final: { x: finalX, y: centerY - CANVAS_LAYOUT.final.height / 2 },
  };
}

export type CanvasOuterEdge = {
  id: string;
  source: string;
  target: string;
};

/** System-managed outer connections: start → shared steps → scenarios → final result. */
export function buildCanvasEdges(structure: WorkStructure): CanvasOuterEdge[] {
  const edges: CanvasOuterEdge[] = [];
  const connect = (source: string, target: string): void => {
    edges.push({ id: `outer:${source}->${target}`, source, target });
  };

  const chain = [SYSTEM_START_ID, ...structure.common_steps.map((step) => step.node_id)];
  for (let index = 1; index < chain.length; index += 1) {
    const source = chain[index - 1];
    const target = chain[index];
    if (source !== undefined && target !== undefined) {
      connect(source, target);
    }
  }
  const last = chain[chain.length - 1] ?? SYSTEM_START_ID;
  const scenarios = participatingScenarios(structure.scenarios);

  if (scenarios.length === 0) {
    connect(last, SYSTEM_FINAL_ID);
    return edges;
  }
  for (const scenario of scenarios) {
    connect(last, scenario.scenario_id);
  }
  for (const scenario of scenarios) {
    connect(scenario.scenario_id, SYSTEM_FINAL_ID);
  }
  return edges;
}

export type CanvasInnerEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle: string;
  targetHandle: InspectionConnection["target_handle"];
};

/** Editable decision tree connections of one scenario frame.

  A connection owned by a decision option uses that option's handle id, so the
  line is drawn from the exact option row it belongs to.
*/
export function buildInnerEdges(scenario: CanvasScenario): CanvasInnerEdge[] {
  return scenario.connections.map((connection) => ({
    id: connection.connection_id,
    source: connection.source_node_id,
    target: connection.target_node_id,
    sourceHandle:
      connection.source_option_id === null || connection.source_option_id === undefined
        ? connection.source_handle
        : `option:${connection.source_option_id}`,
    targetHandle: connection.target_handle,
  }));
}
