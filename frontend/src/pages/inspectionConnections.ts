import type { InspectionConnection } from "../api/inspectionWork";
import type { WorkStructure } from "./inspectionCanvasLayout";

/** Domain rules for manual in-scenario connections (ticket 06).

  Mirrors the backend validation so an illegal drag is rejected the moment it
  happens: both endpoints in one scenario, no self link, no result source, one
  successor per node, no merging into an operation node, no cycle, and only the
  four connection directions.
*/

export type HandleSide = InspectionConnection["source_handle"];

const HANDLE_SIDES: readonly string[] = ["top", "bottom", "left", "right"];

export type ConnectionCandidate = {
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};

export type ConnectOptions = {
  /** Connection being reconnected; its current link must not block the move. */
  ignoreConnectionId?: string;
};

function isHandleSide(value: string | null | undefined): boolean {
  return value === null || value === undefined || HANDLE_SIDES.includes(value);
}

function reaches(graph: Map<string, string[]>, from: string, to: string): boolean {
  const visited = new Set<string>();
  const queue = [from];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || visited.has(current)) {
      continue;
    }
    if (current === to) {
      return true;
    }
    visited.add(current);
    queue.push(...(graph.get(current) ?? []));
  }
  return false;
}

export function canConnect(
  structure: WorkStructure,
  candidate: ConnectionCandidate,
  options: ConnectOptions = {},
): boolean {
  const scenario = structure.scenarios.find((entry) =>
    entry.nodes.some((node) => node.node_id === candidate.source),
  );
  if (scenario === undefined) {
    return false;
  }
  const source = scenario.nodes.find((node) => node.node_id === candidate.source);
  const target = scenario.nodes.find((node) => node.node_id === candidate.target);
  if (source === undefined || target === undefined) {
    return false;
  }
  if (source.node_id === target.node_id) {
    return false;
  }
  if (source.kind === "result") {
    return false;
  }
  if (!isHandleSide(candidate.sourceHandle) || !isHandleSide(candidate.targetHandle)) {
    return false;
  }
  const connections = scenario.connections.filter(
    (connection) => connection.connection_id !== options.ignoreConnectionId,
  );
  if (connections.some((connection) => connection.source_node_id === source.node_id)) {
    return false;
  }
  if (
    target.kind === "operation" &&
    connections.some((connection) => connection.target_node_id === target.node_id)
  ) {
    return false;
  }
  const graph = new Map<string, string[]>();
  for (const connection of connections) {
    const linked = graph.get(connection.source_node_id) ?? [];
    linked.push(connection.target_node_id);
    graph.set(connection.source_node_id, linked);
  }
  return !reaches(graph, target.node_id, source.node_id);
}

/** Coerce a React Flow handle id into a stored side, falling back to a default. */
export function toHandleSide(value: string | null | undefined, fallback: HandleSide): HandleSide {
  return value !== null && value !== undefined && HANDLE_SIDES.includes(value)
    ? (value as HandleSide)
    : fallback;
}

export type NormalizedConnection = {
  source: string;
  target: string;
  sourceHandle: HandleSide;
  targetHandle: HandleSide;
};

/** Apply stored handle defaults to a candidate coming from React Flow. */
export function normalizeCandidate(candidate: ConnectionCandidate): NormalizedConnection {
  return {
    source: candidate.source,
    target: candidate.target,
    sourceHandle: toHandleSide(candidate.sourceHandle, "right"),
    targetHandle: toHandleSide(candidate.targetHandle, "left"),
  };
}
