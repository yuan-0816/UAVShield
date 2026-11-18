import type { InspectionCanvasNode } from "../api/inspectionWork";
import type { CanvasScenario, WorkStructure } from "./inspectionCanvasLayout";

/** Live figure number projection for one work (ticket 17).

  Shared steps come first, then each participating scenario in stored order
  along its effective path; only non-empty groups receive a number, so an
  empty group never takes a slot, reordering renumbers immediately, and the
  backend computes the same numbers from the same saved structure.
*/

/** Operation nodes on the scenario's effective path, in walk order.

  The walk starts at the entry node and follows the saved single-choice
  answers, stopping at the first unanswered decision, at a result node or
  at a broken chain: pending and inactive branches never contribute.
*/
export function activeOperationIds(scenario: CanvasScenario): string[] {
  const byId = new Map(scenario.nodes.map((node) => [node.node_id, node] as const));
  const outgoing = new Map<string, CanvasScenario["connections"]>();
  for (const connection of scenario.connections) {
    const links = outgoing.get(connection.source_node_id) ?? [];
    links.push(connection);
    outgoing.set(connection.source_node_id, links);
  }
  const order: string[] = [];
  const entry = scenario.nodes[0];
  if (entry === undefined) {
    return order;
  }
  const visited = new Set<string>();
  let currentId = entry.node_id;
  while (!visited.has(currentId)) {
    visited.add(currentId);
    const node = byId.get(currentId);
    if (node === undefined) {
      break;
    }
    if (node.kind === "operation") {
      order.push(currentId);
      const link = outgoing.get(currentId)?.[0];
      if (link === undefined) {
        break;
      }
      currentId = link.target_node_id;
      continue;
    }
    if (node.kind === "result") {
      break;
    }
    const answer = scenario.answers[node.node_id];
    if (answer === undefined) {
      break;
    }
    const chosen = (outgoing.get(currentId) ?? []).find(
      (link) => link.source_option_id === answer,
    );
    if (chosen === undefined) {
      break;
    }
    currentId = chosen.target_node_id;
  }
  return order;
}

/** Group id -> sequential figure number for every non-empty group. */
export function figureNumbers(structure: WorkStructure): Record<string, string> {
  const numbers: Record<string, string> = {};
  let counter = 0;

  const visit = (node: InspectionCanvasNode): void => {
    if (node.kind !== "operation") {
      return;
    }
    for (const group of node.figure_groups ?? []) {
      if ((group.usages ?? []).length > 0) {
        counter += 1;
        numbers[group.group_id] = String(counter);
      }
    }
  };

  for (const step of structure.common_steps) {
    visit(step);
  }
  for (const scenario of structure.scenarios) {
    if (scenario.excluded) {
      continue;
    }
    for (const nodeId of activeOperationIds(scenario)) {
      const node = scenario.nodes.find((entry) => entry.node_id === nodeId);
      if (node !== undefined) {
        visit(node);
      }
    }
  }
  return numbers;
}

/** One group's stored caption, or null when the group no longer exists. */
export function figureGroupCaption(structure: WorkStructure, groupId: string): string | null {
  for (const step of structure.common_steps) {
    const group = (step.figure_groups ?? []).find((entry) => entry.group_id === groupId);
    if (group !== undefined) {
      return group.caption ?? "";
    }
  }
  for (const scenario of structure.scenarios) {
    for (const node of scenario.nodes) {
      const group = (node.figure_groups ?? []).find((entry) => entry.group_id === groupId);
      if (group !== undefined) {
        return group.caption ?? "";
      }
    }
  }
  return null;
}
