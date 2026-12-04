import type { InspectionCanvasNode, InspectionFigureUsage } from "../api/inspectionWork";
import type { CanvasScenario, WorkStructure } from "./inspectionCanvasLayout";
import { figureIdsIn } from "./inspectionFieldTokens";

/** Addresses one node that can hold figure groups: a shared step or a
  scenario operation node. `scenarioId` null means a shared step. */
export type FigureTarget = { scenarioId: string | null; nodeId: string };

/** One selectable figure group of this work, with its display label. */
export type FigureGroupOption = {
  group_id: string;
  label: string;
  target: FigureTarget;
};

/** Figure edits owned by the work editor; the canvas adds live projections. */
export type FigureActions = {
  /** The original file: editor, download and inspection views. */
  contentUrl: (materialId: string) => string;
  /** The 480px canvas preview; the content endpoint falls back to the original. */
  thumbnailUrl: (materialId: string) => string;
  materialName: (materialId: string) => string;
  blocked: boolean;
  onAddGroup: (target: FigureTarget) => void;
  onDeleteGroup: (target: FigureTarget, groupId: string) => void;
  onCaptionInput: (target: FigureTarget, groupId: string, caption: string) => void;
  onCaptionCommit: () => void;
  onLayoutChange: (target: FigureTarget, groupId: string, layout: "single" | "double") => void;
  onMoveGroup: (target: FigureTarget, groupId: string, direction: -1 | 1) => void;
  onAddUsage: (target: FigureTarget, groupId: string, materialId: string) => void;
  onRemoveUsage: (target: FigureTarget, usageId: string) => void;
  onReorderUsage: (
    target: FigureTarget,
    groupId: string,
    usageId: string,
    direction: -1 | 1,
  ) => void;
  onMoveUsage: (usageId: string, destination: FigureTarget, groupId: string) => void;
  onPasteUsage: (target: FigureTarget, groupId: string, file: File) => void;
  /** Open the non-destructive editor for one usage (ticket 18). */
  onEditUsage: (target: FigureTarget, groupId: string, usage: InspectionFigureUsage) => void;
};

export type FigureContext = FigureActions & {
  /** Live figure numbers of the locally edited structure. */
  numbers: Record<string, string>;
  /** Every group of this work for insert and move menus. */
  options: FigureGroupOption[];
  /** Groups that are missing or still empty: their tokens are unresolved. */
  unresolved: ReadonlySet<string>;
};

/** DnD payload key carrying a photo material id from the material area. */
export const FIGURE_MATERIAL_MIME = "application/x-uavshield-material";

/** Live figure number projection for one work (ticket 17, ticket 02).

  Shared steps come first, then each participating scenario in stored order
  along its effective path; only non-empty groups receive a number, so an
  empty group never takes a slot, reordering renumbers immediately, and the
  backend computes the same numbers from the same saved structure. A number
  reads `{test item id}-{n}`, e.g. `6.2.1-1` (ticket 02).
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
    const chosen = (outgoing.get(currentId) ?? []).find((link) => link.source_option_id === answer);
    if (chosen === undefined) {
      break;
    }
    currentId = chosen.target_node_id;
  }
  return order;
}

/** Walk every node of one work: report nodes in the order they appear in the
  report (shared steps, then each participating scenario's effective path),
  followed by nodes outside the report content with `inReport` false. */
function walkWorkNodes(
  structure: WorkStructure,
  visit: (node: InspectionCanvasNode, inReport: boolean) => void,
): void {
  for (const step of structure.common_steps) {
    visit(step, true);
  }
  for (const scenario of structure.scenarios) {
    if (scenario.excluded) {
      for (const node of scenario.nodes) {
        visit(node, false);
      }
      continue;
    }
    const activeIds = activeOperationIds(scenario);
    const active = new Set(activeIds);
    for (const nodeId of activeIds) {
      const node = scenario.nodes.find((entry) => entry.node_id === nodeId);
      if (node !== undefined) {
        visit(node, true);
      }
    }
    for (const node of scenario.nodes) {
      if (!active.has(node.node_id)) {
        visit(node, false);
      }
    }
  }
}

/** Ordered group ids of every numbered figure group: shared steps first, then
  each participating scenario's effective path; empty groups take no slot. */
export function figureNumberOrder(structure: WorkStructure): string[] {
  const order: string[] = [];
  walkWorkNodes(structure, (node, inReport) => {
    if (!inReport || node.kind !== "operation") {
      return;
    }
    for (const group of node.figure_groups ?? []) {
      if ((group.usages ?? []).length > 0) {
        order.push(group.group_id);
      }
    }
  });
  return order;
}

/** Group id -> figure number `{test item id}-{n}` for every non-empty group. */
export function figureNumbers(
  structure: WorkStructure,
  testItemId: string,
): Record<string, string> {
  const numbers: Record<string, string> = {};
  figureNumberOrder(structure).forEach((groupId, index) => {
    numbers[groupId] = `${testItemId}-${index + 1}`;
  });
  return numbers;
}

/** Group ids referenced by tokens that resolve to nothing usable.

  Mirrors the backend completion rule: a token inside report content
  (shared steps plus the effective path of every participating scenario)
  resolves only when its group receives a live figure number, so a group in
  an excluded scenario or off the effective path reports as unresolved and
  blocks completion the same way. Text outside report content keeps the
  plain existence check: a missing or still-empty group warns there too,
  while a merely unnumbered group shows its unnumbered label instead.
*/
export function collectUnresolvedFigureIds(structure: WorkStructure): ReadonlySet<string> {
  const numbered = new Set(figureNumberOrder(structure));
  const existing = new Map<string, number>();
  walkWorkNodes(structure, (node) => {
    for (const group of node.figure_groups ?? []) {
      existing.set(group.group_id, (group.usages ?? []).length);
    }
  });
  const unresolved = new Set<string>();
  walkWorkNodes(structure, (node, inReport) => {
    for (const groupId of figureIdsIn(node.text ?? "")) {
      const missingOrEmpty = (existing.get(groupId) ?? 0) === 0;
      const unnumbered = !numbered.has(groupId);
      if (missingOrEmpty || (inReport && unnumbered)) {
        unresolved.add(groupId);
      }
    }
  });
  return unresolved;
}
