import ELK, {
  type ELK as ElkClient,
  type ElkExtendedEdge,
  type ElkNode,
  type ElkPort,
} from "elkjs";

import type { InspectionCanvasNode, InspectionConnection } from "../api/inspectionWork";
import {
  CANVAS_LAYOUT,
  figureBlockHeight,
  nodeSize,
  nodeWidth,
  participatingScenarios,
  type CanvasPoint,
  type CanvasScenario,
  type CanvasSize,
  type WorkStructure,
} from "./inspectionCanvasLayout";

/** Layout adapter for automatic canvas arrangement (ticket 09).

  The page hands over the saved structure and a scope; the adapter returns plain
  node positions (relative to their scenario frame). Everything ELK specific -
  graph nodes, fixed sizes, ports and edges - stays inside this module, so the
  page and the domain data never depend on the layout library's shapes.

  Arrangement uses ELK's layered algorithm for directed graphs: entry to result
  flows left to right, decision option ports keep their top-to-bottom order, and
  every node keeps its fixed canvas size. Reachable results are then gathered
  into one final column after every non-result node, keeping their existing
  top-to-bottom order (ticket 03). Nodes that cannot be reached from the
  scenario entry are laid out in one row below the arranged flow so arrangement
  never hides or repairs data.
*/

/** Extra inputs for layout math beyond the saved structure.

  `nodeSizes` carries React Flow's measured node sizes so stacking uses the real
  rendered height (figure groups, fields, wrapped text and option rows) instead
  of the estimated constants. ELK only decides layers and intra-layer order;
  vertical positions are recomputed from these heights so a later layer never
  floats above an earlier one (ticket 23).
  */
export type AutoLayoutOptions = {
  nodeSizes?: Record<string, CanvasSize>;
};

/** Size used for one node: the canvas measurement, else the estimate including
    its figure groups. */
function layoutSize(node: InspectionCanvasNode, options: AutoLayoutOptions): CanvasSize {
  const measured = options.nodeSizes?.[node.node_id];
  if (measured !== undefined && measured.height > 0) {
    return measured;
  }
  return nodeSize(node.kind, node.options?.length ?? 0, figureBlockHeight(node), nodeWidth(node));
}

export type AutoLayoutScope = { kind: "scenario"; scenarioId: string } | { kind: "all" };

/** Side length of the square ports that stand in for the canvas handles. */
const PORT_SIZE = 2;

let elkClient: ElkClient | null = null;

function elk(): ElkClient {
  if (elkClient === null) {
    elkClient = new ELK();
  }
  return elkClient;
}

/** Vertical slot for port `index` of `count`, ordered top to bottom. */
function portSlot(index: number, count: number, nodeHeight: number): number {
  return (nodeHeight * (index + 1)) / (count + 1);
}

function optionRank(node: InspectionCanvasNode, connection: InspectionConnection): number {
  const options = node.options ?? [];
  const index = options.findIndex((option) => option.option_id === connection.source_option_id);
  return index >= 0 ? index : options.length;
}

/** ELK graph for the entry-rooted part of one scenario frame. */
function buildScenarioGraph(
  scenario: CanvasScenario,
  rootedNodes: InspectionCanvasNode[],
  sizes: Map<string, CanvasSize>,
): ElkNode {
  const rootedIds = new Set(rootedNodes.map((node) => node.node_id));
  const connections = scenario.connections.filter(
    (connection) =>
      rootedIds.has(connection.source_node_id) && rootedIds.has(connection.target_node_id),
  );
  const nodeById = new Map(rootedNodes.map((node) => [node.node_id, node]));

  const incoming = new Map<string, InspectionConnection[]>();
  const outgoing = new Map<string, InspectionConnection[]>();
  for (const connection of connections) {
    incoming.set(connection.target_node_id, [
      ...(incoming.get(connection.target_node_id) ?? []),
      connection,
    ]);
    outgoing.set(connection.source_node_id, [
      ...(outgoing.get(connection.source_node_id) ?? []),
      connection,
    ]);
  }
  // A decision keeps its option order on the east side, so ELK routes the
  // branches in the same top-to-bottom order the options are listed in.
  for (const [nodeId, list] of outgoing) {
    const node = nodeById.get(nodeId);
    if (node?.kind === "decision") {
      list.sort((a, b) => optionRank(node, a) - optionRank(node, b));
    }
  }

  const sourcePortByConnection = new Map<string, string>();
  const targetPortByConnection = new Map<string, string>();
  const children: ElkNode[] = rootedNodes.map((node) => {
    const size =
      sizes.get(node.node_id) ?? nodeSize(node.kind, node.options?.length ?? 0, 0, nodeWidth(node));
    const ports: ElkPort[] = [];
    const targets = incoming.get(node.node_id) ?? [];
    targets.forEach((connection, index) => {
      const portId = `in:${connection.connection_id}`;
      targetPortByConnection.set(connection.connection_id, portId);
      ports.push({
        id: portId,
        x: 0,
        y: portSlot(index, targets.length, size.height),
        width: PORT_SIZE,
        height: PORT_SIZE,
        layoutOptions: { portSide: "WEST", portConstraints: "FIXED_ORDER" },
      });
    });
    const sources = outgoing.get(node.node_id) ?? [];
    sources.forEach((connection, index) => {
      const portId = `out:${connection.connection_id}`;
      sourcePortByConnection.set(connection.connection_id, portId);
      ports.push({
        id: portId,
        x: size.width - PORT_SIZE,
        y: portSlot(index, sources.length, size.height),
        width: PORT_SIZE,
        height: PORT_SIZE,
        layoutOptions: { portSide: "EAST", portConstraints: "FIXED_ORDER" },
      });
    });
    return {
      id: node.node_id,
      width: size.width,
      height: size.height,
      ports,
      layoutOptions: { portConstraints: "FIXED_ORDER" },
    };
  });

  const edges: ElkExtendedEdge[] = connections.map((connection) => ({
    id: connection.connection_id,
    sources: [sourcePortByConnection.get(connection.connection_id) as string],
    targets: [targetPortByConnection.get(connection.connection_id) as string],
  }));

  return {
    id: `scenario:${scenario.scenario_id}`,
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.spacing.nodeNode": String(CANVAS_LAYOUT.nodeGap),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(CANVAS_LAYOUT.columnGap),
    },
    children,
    edges,
  };
}

/** Node ids reachable from the scenario entry along directed connections. */
function rootedNodeIds(scenario: CanvasScenario): Set<string> {
  const entryId = scenario.nodes[0]?.node_id;
  const rooted = new Set<string>();
  if (entryId === undefined) {
    return rooted;
  }
  rooted.add(entryId);
  let changed = true;
  while (changed) {
    changed = false;
    for (const connection of scenario.connections) {
      if (
        rooted.has(connection.source_node_id) &&
        scenario.nodes.some((node) => node.node_id === connection.target_node_id) &&
        !rooted.has(connection.target_node_id)
      ) {
        rooted.add(connection.target_node_id);
        changed = true;
      }
    }
  }
  return rooted;
}

/** ELK children grouped into layers by their x coordinate, ordered top to bottom
    inside a layer. ELK's own y offsets are only used as the within-layer order:
    they already follow the option ports, but its edge alignment can lift a later
    layer above an earlier one. */
function layeredChildren(children: ElkNode[]): Array<{ x: number; nodes: ElkNode[] }> {
  const layers: Array<{ x: number; nodes: ElkNode[] }> = [];
  for (const child of [...children].sort((a, b) => (a.x ?? 0) - (b.x ?? 0))) {
    const x = child.x ?? 0;
    const layer = layers.find((entry) => Math.abs(entry.x - x) < 0.5);
    if (layer === undefined) {
      layers.push({ x, nodes: [child] });
    } else {
      layer.nodes.push(child);
    }
  }
  for (const layer of layers) {
    layer.nodes.sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
  }
  return layers.sort((a, b) => a.x - b.x);
}

async function layoutScenario(
  scenario: CanvasScenario,
  options: AutoLayoutOptions,
): Promise<Record<string, CanvasPoint>> {
  if (scenario.nodes.length === 0) {
    return {};
  }
  const sizes = new Map(
    scenario.nodes.map((node) => [node.node_id, layoutSize(node, options)] as const),
  );
  const rooted = rootedNodeIds(scenario);
  const rootedNodes = scenario.nodes.filter((node) => rooted.has(node.node_id));
  const orphanNodes = scenario.nodes.filter((node) => !rooted.has(node.node_id));
  const contentTop = CANVAS_LAYOUT.scenarioHeader + CANVAS_LAYOUT.scenarioPadding;
  const positions: Record<string, CanvasPoint> = {};

  let contentBottom = contentTop;
  if (rootedNodes.length > 0) {
    const laid = await elk().layout(buildScenarioGraph(scenario, rootedNodes, sizes));
    const children = laid.children ?? [];
    let minX = Number.POSITIVE_INFINITY;
    for (const child of children) {
      minX = Math.min(minX, child.x ?? 0);
    }
    if (!Number.isFinite(minX)) {
      minX = 0;
    }
    // Flat top edge: every layer starts at the same content top. Within one
    // layer nodes stack downward with the fixed gap, so differing real heights
    // never make two branches overlap.
    for (const layer of layeredChildren(children)) {
      const x = CANVAS_LAYOUT.scenarioPadding + layer.x - minX;
      let y = contentTop;
      for (const child of layer.nodes) {
        positions[child.id] = { x, y };
        const size = sizes.get(child.id) ?? CANVAS_LAYOUT.operation;
        y += size.height + CANVAS_LAYOUT.nodeGap;
        contentBottom = Math.max(contentBottom, y - CANVAS_LAYOUT.nodeGap);
      }
    }

    // Results are terminal, so gather every reachable result into one final
    // column after the right edge of all non-result nodes (ticket 03). The
    // existing top-to-bottom order is kept: sorting by the layered y is the
    // option order ELK already produced, never the result type.
    const rootedResults = rootedNodes
      .filter((node) => node.kind === "result")
      .map((node) => ({ id: node.node_id, y: positions[node.node_id]?.y ?? contentTop }))
      .sort((a, b) => a.y - b.y);
    let nonResultRight = Number.NEGATIVE_INFINITY;
    for (const node of rootedNodes) {
      if (node.kind === "result") {
        continue;
      }
      const point = positions[node.node_id];
      if (point === undefined) {
        continue;
      }
      const size = sizes.get(node.node_id) ?? nodeSize(node.kind, 0, 0, nodeWidth(node));
      nonResultRight = Math.max(nonResultRight, point.x + size.width);
    }
    if (rootedResults.length > 0 && Number.isFinite(nonResultRight)) {
      const resultX = nonResultRight + CANVAS_LAYOUT.columnGap;
      let resultY = contentTop;
      for (const result of rootedResults) {
        positions[result.id] = { x: resultX, y: resultY };
        const size = sizes.get(result.id) ?? CANVAS_LAYOUT.result;
        resultY += size.height + CANVAS_LAYOUT.nodeGap;
      }
    }

    // Final flow bottom drives the orphan row, after the result column moved.
    contentBottom = contentTop;
    for (const node of rootedNodes) {
      const point = positions[node.node_id];
      if (point === undefined) {
        continue;
      }
      const size = sizes.get(node.node_id) ?? nodeSize(node.kind, 0, 0, nodeWidth(node));
      contentBottom = Math.max(contentBottom, point.y + size.height);
    }
  }

  // Orphans keep their data and sit in one row below the arranged flow.
  let rowX = CANVAS_LAYOUT.scenarioPadding;
  const rowY = contentBottom + CANVAS_LAYOUT.nodeGap;
  for (const orphan of orphanNodes) {
    positions[orphan.node_id] = { x: rowX, y: rowY };
    rowX +=
      (sizes.get(orphan.node_id) ?? nodeSize(orphan.kind, 0, 0, nodeWidth(orphan))).width +
      CANVAS_LAYOUT.nodeGap;
  }
  return positions;
}

/** New in-frame positions for the given scope; positions only, no data edits. */
export async function layoutWorkStructure(
  structure: WorkStructure,
  scope: AutoLayoutScope,
  options: AutoLayoutOptions = {},
): Promise<Record<string, CanvasPoint>> {
  const visible = participatingScenarios(structure.scenarios);
  const targets =
    scope.kind === "all"
      ? visible
      : visible.filter((scenario) => scenario.scenario_id === scope.scenarioId);
  const positions: Record<string, CanvasPoint> = {};
  for (const scenario of targets) {
    Object.assign(positions, await layoutScenario(scenario, options));
  }
  return positions;
}

/** Apply computed positions as the only change; returns input when unchanged. */
export function applyLayoutPositions(
  structure: WorkStructure,
  positions: Record<string, CanvasPoint>,
): WorkStructure {
  if (Object.keys(positions).length === 0) {
    return structure;
  }
  let changed = false;
  const scenarios = structure.scenarios.map((scenario) => {
    if (scenario.excluded) {
      return scenario;
    }
    const nodes = scenario.nodes.map((node) => {
      const point = positions[node.node_id];
      if (point === undefined) {
        return node;
      }
      if (node.position !== null && node.position !== undefined) {
        if (node.position.x === point.x && node.position.y === point.y) {
          return node;
        }
      }
      changed = true;
      return { ...node, position: point };
    });
    return changed || nodes.some((node, index) => node !== scenario.nodes[index])
      ? { ...scenario, nodes }
      : scenario;
  });
  return changed ? { common_steps: structure.common_steps, scenarios } : structure;
}
