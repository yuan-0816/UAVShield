import type { InspectionConnection } from "../api/inspectionWork";
import type { CanvasScenario, WorkStructure } from "./inspectionCanvasLayout";

/** One batch delete of selected canvas elements (ticket 17).

  The page applies the whole selection to its local structure snapshot and lets
  the existing auto-save write that snapshot once. That keeps one user action,
  one history entry and one save: no partially applied multi-request selection.
  Node removal follows the backend's single-delete structure rules (incident
  links go with the node, and a plain operation between one predecessor and one
  successor is reconnected), so batch delete leaves the same shape a sequence
  of single deletes would have left.

  The first node of every scenario is its entry (ticket 18). The backend keeps
  it undeletable, so the frontend blocks it before any request; this helper
  identifies it for both the Delete key and the batch path.
*/

/** The first node of a scenario is its entry and is never deletable. */
export function isScenarioEntryNode(structure: WorkStructure, nodeId: string): boolean {
  return structure.scenarios.some((scenario) => scenario.nodes[0]?.node_id === nodeId);
}

function newConnectionId(): string {
  const random = globalThis.crypto?.randomUUID?.();
  return random ?? `conn-${Math.random().toString(36).slice(2)}`;
}

function withoutNode(scenario: CanvasScenario, nodeId: string): CanvasScenario {
  const position = scenario.nodes.findIndex((node) => node.node_id === nodeId);
  if (position < 0) {
    return scenario;
  }
  const node = scenario.nodes[position];
  if (node === undefined) {
    return scenario;
  }
  const incoming = scenario.connections.filter(
    (connection) => connection.target_node_id === nodeId,
  );
  const outgoing = scenario.connections.filter(
    (connection) => connection.source_node_id === nodeId,
  );
  let connections = scenario.connections.filter(
    (connection) =>
      connection.source_node_id !== nodeId && connection.target_node_id !== nodeId,
  );
  // Only a plain operation in a linear chain is guessed back together; decision
  // branches and results simply lose their links, matching the backend.
  if (
    node.kind === "operation" &&
    incoming.length === 1 &&
    outgoing.length === 1 &&
    incoming[0] !== undefined &&
    outgoing[0] !== undefined &&
    incoming[0].source_node_id !== outgoing[0].target_node_id
  ) {
    const rewired: InspectionConnection = {
      ...incoming[0],
      connection_id: newConnectionId(),
      target_node_id: outgoing[0].target_node_id,
      target_handle: outgoing[0].target_handle,
    };
    connections = [...connections, rewired];
  }
  const answers: Record<string, string> = {};
  for (const [node, option] of Object.entries(scenario.answers)) {
    if (node !== nodeId) {
      answers[node] = option;
    }
  }
  return {
    ...scenario,
    nodes: scenario.nodes.filter((entry) => entry.node_id !== nodeId),
    connections,
    answers,
  };
}

/** Remove all selected node and connection ids from one structure snapshot. */
export function removeCanvasSelection(
  structure: WorkStructure,
  selectedIds: ReadonlySet<string>,
): WorkStructure {
  const commonSteps = structure.common_steps.filter(
    (step) => !selectedIds.has(step.node_id),
  );
  const scenarios = structure.scenarios.map((scenario) => {
    let next = scenario;
    for (const node of scenario.nodes) {
      if (selectedIds.has(node.node_id)) {
        next = withoutNode(next, node.node_id);
      }
    }
    const removedConnection = next.connections.some((connection) =>
      selectedIds.has(connection.connection_id),
    );
    return removedConnection
      ? {
          ...next,
          connections: next.connections.filter(
            (connection) => !selectedIds.has(connection.connection_id),
          ),
        }
      : next;
  });
  return { common_steps: commonSteps, scenarios };
}
