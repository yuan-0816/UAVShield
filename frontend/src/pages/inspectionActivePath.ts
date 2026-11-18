import type { CanvasScenario } from "./inspectionCanvasLayout";

/** Active path of one scenario decision tree (ticket 07).

  The walk starts at the entry node and follows the saved single-choice
  answers. It stops at the first decision the inspector has not answered:
  from there every branch is 待選擇, not 未啟用. Branches a saved answer did
  not choose, plus anything the entry cannot reach, stay 未啟用 with their
  data intact. Only the resulting states drive styling; no data is changed.
*/

export type PathState = "active" | "pending" | "inactive";

export type ScenarioPath = {
  nodes: Record<string, PathState>;
  edges: Record<string, PathState>;
};

export const PATH_STATES: readonly PathState[] = ["active", "pending", "inactive"];

export function computeScenarioPath(scenario: CanvasScenario): ScenarioPath {
  const nodes: Record<string, PathState> = {};
  const edges: Record<string, PathState> = {};
  const entry = scenario.nodes[0];
  if (entry === undefined) {
    return { nodes, edges };
  }

  const outgoing = new Map<string, CanvasScenario["connections"]>();
  for (const connection of scenario.connections) {
    const links = outgoing.get(connection.source_node_id) ?? [];
    links.push(connection);
    outgoing.set(connection.source_node_id, links);
  }
  const byId = new Map(scenario.nodes.map((node) => [node.node_id, node] as const));

  const pendingSeeds: string[] = [];
  const visited = new Set<string>();
  let currentId = entry.node_id;
  while (!visited.has(currentId)) {
    visited.add(currentId);
    nodes[currentId] = "active";
    const node = byId.get(currentId);
    if (node === undefined || node.kind === "result") {
      break;
    }
    const links = outgoing.get(currentId) ?? [];
    if (node.kind === "operation") {
      const link = links[0];
      if (link === undefined) {
        break;
      }
      edges[link.connection_id] = "active";
      currentId = link.target_node_id;
      continue;
    }
    const answer = scenario.answers[node.node_id];
    if (answer === undefined) {
      for (const link of links) {
        edges[link.connection_id] = "pending";
        pendingSeeds.push(link.target_node_id);
      }
      break;
    }
    const chosen = links.find((link) => link.source_option_id === answer);
    for (const link of links) {
      edges[link.connection_id] =
        link.connection_id === chosen?.connection_id ? "active" : "inactive";
    }
    if (chosen === undefined) {
      break;
    }
    currentId = chosen.target_node_id;
  }

  // Everything reachable from an unanswered branch is 待選擇 until answered.
  const queue = [...pendingSeeds];
  const seen = new Set(pendingSeeds);
  while (queue.length > 0) {
    const nodeId = queue.shift();
    if (nodeId === undefined) {
      break;
    }
    if (nodes[nodeId] === "active") {
      continue;
    }
    if (nodes[nodeId] === undefined) {
      nodes[nodeId] = "pending";
    }
    for (const link of outgoing.get(nodeId) ?? []) {
      if (edges[link.connection_id] === undefined) {
        edges[link.connection_id] = "pending";
      }
      if (!seen.has(link.target_node_id)) {
        seen.add(link.target_node_id);
        queue.push(link.target_node_id);
      }
    }
  }

  for (const node of scenario.nodes) {
    if (nodes[node.node_id] === undefined) {
      nodes[node.node_id] = "inactive";
    }
  }
  for (const connection of scenario.connections) {
    if (edges[connection.connection_id] === undefined) {
      edges[connection.connection_id] = "inactive";
    }
  }
  return { nodes, edges };
}
