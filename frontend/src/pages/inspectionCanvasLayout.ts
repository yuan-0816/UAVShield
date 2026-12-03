import type {
  InspectionCanvasNode,
  InspectionConnection,
  InspectionFieldDefinition,
  InspectionHandleSide,
  InspectionScenario,
} from "../api/inspectionWork";
import {
  routeOrthogonalPaths,
  type OrthogonalRouteRequest,
  type RouteBounds,
  type RoutePoint,
  type RouteRect,
} from "./inspectionCanvasRouting";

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

/** Legacy connections may carry the removed top/bottom sides (ticket 21).

  Only the left target and the right source handle are rendered now, so a
  stored connection is coerced on load and again when its edge is built. The
  next save then writes the normalized sides back. Decision option sources keep
  their owning option; the option row itself sits on the right.
  */
export function normalizeConnectionHandles(connection: InspectionConnection): InspectionConnection {
  if (connection.source_handle === "right" && connection.target_handle === "left") {
    return connection;
  }
  return { ...connection, source_handle: "right", target_handle: "left" };
}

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
      connections: (scenario.connections ?? []).map(normalizeConnectionHandles),
      answers: scenario.answers ?? {},
    })),
  };
}

/** Scenarios currently participating in the inspection, in display order. */
export function participatingScenarios(scenarios: CanvasScenario[]): CanvasScenario[] {
  return scenarios.filter((scenario) => !scenario.excluded);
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
  /** Left shift kept after a drop so a released frame stays where it grew.

    Only the left edge can grow outwards; dragging upward no longer moves the
    column (ticket 20), so there is no vertical component to keep.
  */
  columnShift?: { left: number };
  /** Per-scenario routed-bounds and route cache; unchanged scenarios skip routing. */
  routeBoundsCache?: Map<
    string,
    { signature: string; right: number; bottom: number; routes: Map<string, RoutePoint[]> }
  >;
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
  operation: { width: 350, height: 132 },
  result: { width: 350, height: 140 },
  decision: { width: 350, height: 104 },
  decisionOptionRow: 44,
  decisionFooter: 64,
  nodeGap: 48,
  final: { width: 160, height: 96 },
  // Left inset of the frame content area for routed connections. The header
  // and control bars sit above SCENARIO_CONTENT_TOP and must stay uncovered.
  routeContentLeft: 4,
  // Report figure blocks inside an operation node or shared step (ticket 17).
  // The caption row moved into the header, and the layout/order controls now
  // sit in their own 28px row below the drop zone (figure-group-display 02).
  figureGroupHeader: 26,
  figureThumbnailRow: 60,
  figureGroupControls: 28,
  figureGroupHint: 20,
  figureGroupGap: 6,
} as const;

export const SYSTEM_START_ID = "system-start";
export const SYSTEM_FINAL_ID = "system-final";
export const ADD_COMMON_STEP_ID = "system-add-common-step";

/** Resizable node width bounds shared by the canvas UI and the backend (ticket 04). */
export const NODE_WIDTH_MIN = 200;
export const NODE_WIDTH_MAX = 480;

/** Clamp a requested width into the editable range. */
export function clampNodeWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return NODE_WIDTH_MIN;
  }
  return Math.min(NODE_WIDTH_MAX, Math.max(NODE_WIDTH_MIN, Math.round(width)));
}

/** Width of one node: its saved width when present, else the kind's default.

  Operation, result, shared-step and decision nodes all share the 350px default
  and the same 200-480 editable range (figure-group-display ticket 01, replacing
  the fixed decision width from ticket 04).
  */
export function nodeWidth(node: InspectionCanvasNode): number {
  return node.width === null || node.width === undefined
    ? CANVAS_LAYOUT.operation.width
    : clampNodeWidth(node.width);
}

/** First content row starts below the scenario title bar plus the fixed padding. */
export const SCENARIO_CONTENT_TOP = CANVAS_LAYOUT.scenarioHeader + CANVAS_LAYOUT.scenarioPadding;

/** Extra height one node gains from its report figure groups.

  Every group contributes a header row, one thumbnail row per layout line
  (an empty group still reserves its drop row), the control row and the drop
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
      CANVAS_LAYOUT.figureGroupControls +
      CANVAS_LAYOUT.figureGroupHint +
      CANVAS_LAYOUT.figureGroupGap;
  }
  return height + CANVAS_LAYOUT.figureGroupGap;
}

/** Fixed size used by layout math for one inner node of the given kind.

  `width` is the saved width of a resizable node; omitted falls back to the
  kind's default. Operation, result, shared-step and decision nodes all resize
  within the same range (figure-group-display ticket 01).
  */
export function nodeSize(
  kind: InspectionCanvasNode["kind"],
  optionCount = 0,
  figureHeight = 0,
  width?: number | null,
): CanvasSize {
  if (kind === "result") {
    return {
      width:
        width === undefined || width === null ? CANVAS_LAYOUT.result.width : clampNodeWidth(width),
      height: CANVAS_LAYOUT.result.height,
    };
  }
  if (kind === "decision") {
    return {
      width:
        width === undefined || width === null
          ? CANVAS_LAYOUT.decision.width
          : clampNodeWidth(width),
      height:
        CANVAS_LAYOUT.decision.height +
        optionCount * CANVAS_LAYOUT.decisionOptionRow +
        CANVAS_LAYOUT.decisionFooter,
    };
  }
  const base = CANVAS_LAYOUT.operation;
  return {
    width: width === undefined || width === null ? base.width : clampNodeWidth(width),
    height: base.height + figureHeight,
  };
}

/** Default in-frame position for a node without a saved position.

  Earlier nodes reserve their real widths so a widened neighbour never makes
  the next default-position node overlap it (ticket 04).
  */
export function defaultNodePosition(index: number, nodes?: InspectionCanvasNode[]): CanvasPoint {
  let x = CANVAS_LAYOUT.scenarioPadding;
  if (nodes === undefined) {
    x += index * (CANVAS_LAYOUT.operation.width + CANVAS_LAYOUT.nodeGap);
  } else {
    for (let position = 0; position < index; position += 1) {
      const previous = nodes[position];
      if (previous !== undefined) {
        x += nodeWidth(previous) + CANVAS_LAYOUT.nodeGap;
      }
    }
  }
  return {
    x,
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
        ? defaultNodePosition(index, nodes)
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
  /** Frame-relative routed points per connection, shared with edge rendering. */
  scenarioRoutes: Record<string, Map<string, RoutePoint[]>>;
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

/** One node card as a routing rectangle in frame-relative coordinates. */
export function scenarioNodeRect(entry: { position: CanvasPoint; size: CanvasSize }): RouteRect {
  return {
    x: entry.position.x,
    y: entry.position.y,
    width: entry.size.width,
    height: entry.size.height,
  };
}

/** A node participating in handle geometry; option ids give decision row order. */
export type CanvasHandleNode = {
  position: CanvasPoint;
  size: CanvasSize;
  optionIds?: string[];
};

/** Pixel geometry of decision option handles inside their card.

  Mirrors the CSS card: 69px covers the top padding, label, question input and
  their gaps; each option row plus the flex gap is 39px tall. These are the
  anchors React Flow renders, so frame bounds and edge paths stay attached to
  the option row the user connected instead of the card midpoint.
  */
export const DECISION_OPTION_HANDLE_GEOMETRY = { top: 69, row: 39 } as const;

/** Vertical offset of one decision option's source handle inside its card. */
function decisionOptionOffset(optionIndex: number): number {
  return (
    DECISION_OPTION_HANDLE_GEOMETRY.top +
    optionIndex * DECISION_OPTION_HANDLE_GEOMETRY.row +
    DECISION_OPTION_HANDLE_GEOMETRY.row / 2
  );
}

/** Point on a node's border where a handle sits.

  `optionId` selects the exact decision option row; without it the side's
  midpoint is used. Layout sizing and edge rendering both call this function so
  frame bounds always describe the real routed path.
  */
export function canvasHandlePoint(
  node: CanvasHandleNode,
  side: InspectionHandleSide,
  optionId: string | null = null,
): CanvasPoint {
  if (side === "right" && optionId !== null && node.optionIds !== undefined) {
    const optionIndex = node.optionIds.indexOf(optionId);
    if (optionIndex >= 0) {
      return {
        x: node.position.x + node.size.width,
        y: node.position.y + decisionOptionOffset(optionIndex),
      };
    }
  }
  return handlePoint(node.position, node.size, side);
}

type ScenarioNodeLayout = Record<string, CanvasHandleNode>;

/** Cache key of one card rectangle. */
export function rectGeometryKey(id: string, rect: RouteRect): string {
  return `${id}:${rect.x},${rect.y},${rect.width},${rect.height}`;
}

/** Cache key of one node's position, size and decision option order. */
export function nodeGeometryKey(
  id: string,
  entry: { position: CanvasPoint; size: CanvasSize; optionIds?: string[] },
): string {
  const options =
    entry.optionIds === undefined || entry.optionIds.length === 0
      ? ""
      : `:${entry.optionIds.join(",")}`;
  return `${id}:${entry.position.x},${entry.position.y},${entry.size.width},${entry.size.height}${options}`;
}

/** Cache key of one connection including both handles and its option row. */
export function connectionGeometryKey(connection: InspectionConnection): string {
  const normalized = normalizeConnectionHandles(connection);
  const option =
    normalized.source_option_id === null || normalized.source_option_id === undefined
      ? ""
      : `#${normalized.source_option_id}`;
  return `${normalized.connection_id}:${normalized.source_node_id}>${normalized.target_node_id}@${normalized.source_handle}>${normalized.target_handle}${option}`;
}

/** Shared geometry signature for layout frame bounds and canvas route caches. */
export function geometrySignature(
  entries: ReadonlyArray<{
    id: string;
    position: CanvasPoint;
    size: CanvasSize;
    optionIds?: string[];
  }>,
  connections: readonly InspectionConnection[],
  prefix: ReadonlyArray<string | number> = [],
): string {
  return [
    ...prefix.map(String),
    ...entries.map((entry) => nodeGeometryKey(entry.id, entry)),
    ...connections.map(connectionGeometryKey),
  ].join("|");
}

/** Outer-edge cache key: common steps plus only the frames this edge connects.

  Dragging a node inside one frame changes that frame's outer edges while every
  unrelated outer edge keeps its cached geometry and edge identity.
  */
export function outerEdgeGeometryKey(
  edge: { source: string; target: string },
  frameRects: Record<string, RouteRect>,
  stepRects: Record<string, RouteRect>,
  systemRects: Record<string, RouteRect> = {},
): string {
  const steps = Object.keys(stepRects)
    .sort()
    .map((id) => rectGeometryKey(id, stepRects[id]!));
  const endpoints = [edge.source, edge.target].flatMap((id) => {
    const rect = frameRects[id] ?? systemRects[id];
    return rect === undefined ? [] : [rectGeometryKey(id, rect)];
  });
  return [...steps, ...endpoints, `edge:${edge.source}>${edge.target}`].join("|");
}

/** Routed extent of every committed inner connection, relative to its frame.

  The router keeps 16px clear of sibling cards, separates parallel lanes by 8px,
  never covers the frame header / control bar, and gives each edge the same
  deterministic geometry the canvas renders. Frame width and height union these
  bounds with the node content. The routed points are returned so edge rendering
  can reuse this pass instead of routing a second time.
  */
export function scenarioConnectionBounds(
  scenario: CanvasScenario,
  nodeLayout: ScenarioNodeLayout,
  cache?: Map<
    string,
    { signature: string; right: number; bottom: number; routes: Map<string, RoutePoint[]> }
  >,
): { right: number; bottom: number; routes: Map<string, RoutePoint[]> } {
  const optionsById = new Map(
    scenario.nodes.map((node) => [node.node_id, node.options?.map((option) => option.option_id)]),
  );
  const entries = Object.entries(nodeLayout).map(([nodeId, entry]) => ({
    id: nodeId,
    ...entry,
    optionIds: entry.optionIds ?? optionsById.get(nodeId),
  }));
  const signature = geometrySignature(entries, scenario.connections);
  const cached = cache?.get(scenario.scenario_id);
  if (cached !== undefined && cached.signature === signature) {
    return { right: cached.right, bottom: cached.bottom, routes: cached.routes };
  }
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  const bounds: RouteBounds = {
    left: CANVAS_LAYOUT.routeContentLeft,
    top: SCENARIO_CONTENT_TOP,
  };
  const requests: OrthogonalRouteRequest[] = [];
  for (const connection of scenario.connections) {
    const normalized = normalizeConnectionHandles(connection);
    const source = entriesById.get(normalized.source_node_id);
    const target = entriesById.get(normalized.target_node_id);
    if (source === undefined || target === undefined) {
      continue;
    }
    const obstacleRects: RouteRect[] = [];
    for (const entry of entries) {
      if (entry.id === normalized.source_node_id || entry.id === normalized.target_node_id) {
        continue;
      }
      obstacleRects.push(scenarioNodeRect(entry));
    }
    requests.push({
      id: normalized.connection_id,
      source: {
        point: canvasHandlePoint(source, normalized.source_handle, normalized.source_option_id),
        side: normalized.source_handle,
        card: scenarioNodeRect(source),
      },
      target: {
        point: canvasHandlePoint(target, normalized.target_handle),
        side: normalized.target_handle,
        card: scenarioNodeRect(target),
      },
      obstacles: obstacleRects,
      bounds,
    });
  }
  let right = 0;
  let bottom = 0;
  const routes = new Map<string, RoutePoint[]>();
  for (const route of routeOrthogonalPaths(requests)) {
    right = Math.max(right, route.bounds.right);
    bottom = Math.max(bottom, route.bounds.bottom);
    routes.set(route.id, route.points);
  }
  const result = { right, bottom, routes };
  cache?.set(scenario.scenario_id, { signature, ...result });
  return result;
}

type ScenarioPlacement = {
  origin: CanvasPoint;
  size: CanvasSize;
  nodes: Record<string, CanvasPoint>;
  routes: Map<string, RoutePoint[]>;
};

/** Size one frame needs to contain its nodes, never smaller than the minimum.

  `origin` is the frame's slot position on the canvas. A node dragged inside
  this frame arrives as an absolute drag coordinate, so it is converted back to
  frame-relative coordinates against the frame it belongs to; inner relative
  positions and therefore the frame size stay unchanged while moving.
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
  let contentRight = 0;
  let contentBottom = 0;
  const rects: Record<string, { position: CanvasPoint; size: CanvasSize }> = {};
  for (const node of scenario.nodes) {
    const dragged = drag[node.node_id];
    let point =
      dragged !== undefined
        ? { x: dragged.x - origin.x, y: dragged.y - origin.y }
        : innerNodePosition(scenario.nodes, node.node_id).point;
    if (dragged !== undefined) {
      // Once the column cannot move further left, the node stops at the fixed
      // padding instead of leaving the frame (ticket 08). The top edge never
      // grows: the node stops at the first content row instead (ticket 20).
      point = {
        x: Math.max(CANVAS_LAYOUT.scenarioPadding, point.x),
        y: Math.max(SCENARIO_CONTENT_TOP, point.y),
      };
    }
    nodes[node.node_id] = point;
    const size =
      options.nodeSizes?.[node.node_id] ??
      nodeSize(node.kind, node.options?.length ?? 0, figureBlockHeight(node), nodeWidth(node));
    rects[node.node_id] = { position: point, size };
    contentRight = Math.max(contentRight, point.x + size.width);
    contentBottom = Math.max(contentBottom, point.y + size.height);
  }
  const routeBounds = scenarioConnectionBounds(scenario, rects, options.routeBoundsCache);
  contentRight = Math.max(contentRight, routeBounds.right);
  contentBottom = Math.max(contentBottom, routeBounds.bottom);
  return {
    origin,
    size: frameSizeFor(contentRight, contentBottom),
    nodes,
    routes: routeBounds.routes,
  };
}

/** Right edge of the shared-step row. Each step reserves its real width so a
  widened step pushes the next step and the scenario column right (ticket 04). */
function stepWidthOf(step: InspectionCanvasNode, options: CanvasLayoutOptions): number {
  const measured = options.nodeSizes?.[step.node_id]?.width;
  return measured !== undefined && measured > 0 ? measured : nodeWidth(step);
}

function flowEndXOf(steps: InspectionCanvasNode[], options: CanvasLayoutOptions = {}): number {
  if (steps.length === 0) {
    return CANVAS_LAYOUT.start.width;
  }
  let x = CANVAS_LAYOUT.start.width + CANVAS_LAYOUT.columnGap;
  steps.forEach((step, index) => {
    x += stepWidthOf(step, options);
    if (index < steps.length - 1) {
      x += CANVAS_LAYOUT.stepGap;
    }
  });
  return x;
}

/** Left edge of the scenario column before any leftward growth (ticket 08). */
export function scenarioColumnX(
  structure: WorkStructure,
  options: CanvasLayoutOptions = {},
): number {
  const flowEndX = flowEndXOf(structure.common_steps, options);
  return structure.common_steps.length === 0
    ? flowEndX + CANVAS_LAYOUT.columnGap + CANVAS_LAYOUT.addEntry.width + CANVAS_LAYOUT.columnGap
    : flowEndX + CANVAS_LAYOUT.columnGap;
}

/** Smallest absolute x a scenario node may reach once the left gap is used up. */
export function clampScenarioNodeX(
  structure: WorkStructure,
  x: number,
  options: CanvasLayoutOptions = {},
): number {
  return Math.max(
    scenarioColumnX(structure, options) - CANVAS_LAYOUT.columnGap + CANVAS_LAYOUT.scenarioPadding,
    x,
  );
}

/** Smallest absolute y a scenario node may reach: its frame's first content row.

  The frame top never moves (ticket 20), so a node dragged above the top stops
  at the fixed header plus padding instead of pushing the column upward.
*/
export function clampScenarioNodeY(scenarioTopY: number, y: number): number {
  return Math.max(scenarioTopY + SCENARIO_CONTENT_TOP, y);
}

/** Leftmost dragged content (nodes and their handle stubs), or null if none. */
function scenarioDraggedLeft(
  scenario: CanvasScenario,
  origin: CanvasPoint,
  options: CanvasLayoutOptions,
): number | null {
  const drag = options.dragPositions ?? {};
  let left = Number.POSITIVE_INFINITY;
  let hasDragged = false;
  for (const node of scenario.nodes) {
    const dragged = drag[node.node_id];
    const position =
      dragged === undefined
        ? innerNodePosition(scenario.nodes, node.node_id).point
        : { x: dragged.x - origin.x, y: dragged.y - origin.y };
    if (dragged !== undefined) {
      left = Math.min(left, position.x);
      hasDragged = true;
    }
  }
  return hasDragged ? left : null;
}

function stackPlacements(
  scenarios: CanvasScenario[],
  originX: number,
  topY: number,
  options: CanvasLayoutOptions,
): { origin: CanvasPoint; placement: ScenarioPlacement }[] {
  const placed: { origin: CanvasPoint; placement: ScenarioPlacement }[] = [];
  let stackY = topY;
  for (const scenario of scenarios) {
    const origin = { x: originX, y: stackY };
    const placement = placeScenario(scenario, origin, options);
    placed.push({ origin, placement });
    stackY += placement.size.height + CANVAS_LAYOUT.scenarioGap;
  }
  return placed;
}

/** Left shift needed by dragged content, or kept from the last drop.

  Only the left edge grows the whole column. The frame top stays at y=0 and a
  node dragged above it stops at the fixed content top (ticket 20), so this
  function never returns a vertical component.
*/
export function scenarioColumnShift(
  structure: WorkStructure,
  options: CanvasLayoutOptions = {},
): { left: number } {
  const scenarios = participatingScenarios(structure.scenarios);
  if (scenarios.length === 0) {
    return { left: 0 };
  }
  const scenarioX = scenarioColumnX(structure, options);
  // First measure the unshifted column to learn how far dragged content reaches
  // outside the left padding, then move the whole column by that amount.
  const preliminary = stackPlacements(scenarios, scenarioX, 0, options);
  let neededLeft = 0;
  preliminary.forEach(({ origin }, index) => {
    const scenario = scenarios[index];
    if (scenario === undefined) {
      return;
    }
    const left = scenarioDraggedLeft(scenario, origin, options);
    if (left === null) {
      return;
    }
    neededLeft = Math.max(neededLeft, CANVAS_LAYOUT.scenarioPadding - left);
  });
  return { left: Math.min(CANVAS_LAYOUT.columnGap, Math.max(0, neededLeft)) };
}

export function buildCanvasLayout(
  structure: WorkStructure,
  options: CanvasLayoutOptions = {},
): CanvasLayout {
  const { common_steps: steps } = structure;
  const scenarios = participatingScenarios(structure.scenarios);
  const stepX = (index: number): number => {
    let x = CANVAS_LAYOUT.start.width + CANVAS_LAYOUT.columnGap;
    for (let position = 0; position < index; position += 1) {
      const step = steps[position];
      if (step !== undefined) {
        x += stepWidthOf(step, options) + CANVAS_LAYOUT.stepGap;
      }
    }
    return x;
  };
  const flowEndX = flowEndXOf(steps, options);
  const scenarioX = scenarioColumnX(structure, options);

  const baseShift = scenarioColumnShift(structure, options);
  const drag = options.dragPositions ?? {};
  const hasDraggedNode = scenarios.some((scenario) =>
    scenario.nodes.some((node) => drag[node.node_id] !== undefined),
  );
  const keptShift = options.columnShift ?? { left: 0 };
  // While a node is dragged, its absolute pointer position drives the shift, so
  // the frame can also shrink as the node moves back inside. After the drop the
  // same shift is kept in session state until the structure changes.
  const shiftLeft = hasDraggedNode
    ? baseShift.left
    : Math.min(CANVAS_LAYOUT.columnGap, Math.max(baseShift.left, keptShift.left));
  const placements = stackPlacements(scenarios, scenarioX - shiftLeft, 0, options);

  let uniformWidth: number = CANVAS_LAYOUT.scenario.width;
  for (const { placement } of placements) {
    uniformWidth = Math.max(uniformWidth, placement.size.width);
  }

  const scenarioPositions: Record<string, CanvasPoint> = {};
  const scenarioSizes: Record<string, CanvasSize> = {};
  const scenarioRoutes: Record<string, Map<string, RoutePoint[]>> = {};
  const operationPositions: Record<string, CanvasPoint> = {};
  placements.forEach(({ origin, placement }, index) => {
    const scenario = scenarios[index];
    if (scenario === undefined) {
      return;
    }
    scenarioPositions[scenario.scenario_id] = origin;
    scenarioSizes[scenario.scenario_id] = { width: uniformWidth, height: placement.size.height };
    scenarioRoutes[scenario.scenario_id] = placement.routes;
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
      ? scenarioX - shiftLeft + uniformWidth + CANVAS_LAYOUT.columnGap
      : flowEndX + CANVAS_LAYOUT.columnGap;
  // The stack top never moves: only leftward growth shifts the column and a
  // dropped node keeps that left shift (tickets 08 and 20).
  const stackTop = placements[0]?.origin.y ?? 0;
  const lastPlacement = placements[placements.length - 1];
  const stackBottom =
    lastPlacement === undefined ? 0 : lastPlacement.origin.y + lastPlacement.placement.size.height;
  const centerY = (stackTop + stackBottom) / 2;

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
    scenarioRoutes,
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
  return scenario.connections.map((connection) => {
    const normalized = normalizeConnectionHandles(connection);
    return {
      id: normalized.connection_id,
      source: normalized.source_node_id,
      target: normalized.target_node_id,
      sourceHandle:
        normalized.source_option_id === null || normalized.source_option_id === undefined
          ? normalized.source_handle
          : `option:${normalized.source_option_id}`,
      targetHandle: normalized.target_handle,
    };
  });
}
