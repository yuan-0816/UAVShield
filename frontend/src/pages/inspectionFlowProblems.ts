import type { components } from "../api/generated";
import type { InspectionConnection } from "../api/inspectionWork";
import { fieldIdsIn } from "./inspectionFieldTokens";
import type { CanvasScenario, WorkStructure } from "./inspectionCanvasLayout";

/** Flow problems of one inspection work (ticket 08).

  Mirrors `backend/src/uavshield/inspection_work/flow_validation.py` so the
  canvas marks problems live under the same domain rules the backend
  reports. The backend stays the authority: its problem list API and the
  completion command (ticket 22) re-run these checks on saved data.
*/

export type FlowProblem = components["schemas"]["FlowProblem"];
export type FlowProblemType = FlowProblem["problem_type"];
export type FlowProblemElementKind = FlowProblem["element_kind"];

/** Same key map as the backend module; message text lives only in i18n. */
const MESSAGE_KEYS: Record<FlowProblemType, string> = {
  scenario_entry_missing: "inspectionWork.flow.entryMissing",
  operation_blank: "inspectionWork.flow.operationBlank",
  result_missing: "inspectionWork.flow.resultMissing",
  result_unreachable: "inspectionWork.flow.resultUnreachable",
  connection_cycle: "inspectionWork.flow.connectionCycle",
  connection_cross_scenario: "inspectionWork.flow.connectionCrossScenario",
  connection_endpoint_invalid: "inspectionWork.flow.connectionEndpointInvalid",
  connection_duplicate_successor: "inspectionWork.flow.connectionDuplicateSuccessor",
  decision_question_blank: "inspectionWork.flow.decisionQuestionBlank",
  decision_option_count: "inspectionWork.flow.decisionOptionCount",
  decision_option_blank: "inspectionWork.flow.decisionOptionBlank",
  decision_option_duplicate: "inspectionWork.flow.decisionOptionDuplicate",
};

function problem(
  problemType: FlowProblemType,
  scenarioId: string | null,
  elementKind: FlowProblemElementKind,
  elementIds: string[],
): FlowProblem {
  return {
    problem_type: problemType,
    message_key: MESSAGE_KEYS[problemType],
    params: {},
    scenario_id: scenarioId,
    element_kind: elementKind,
    element_ids: elementIds,
  };
}

function normalizeSingleLine(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/** Nodes the entry can reach, ignoring saved answers (structural walk). */
function reachableNodeIds(scenario: CanvasScenario): Set<string> {
  const nodeIds = new Set(scenario.nodes.map((node) => node.node_id));
  const entry = scenario.nodes[0]?.node_id;
  if (entry === undefined) {
    return new Set();
  }
  const outgoing = new Map<string, string[]>();
  for (const connection of scenario.connections) {
    if (nodeIds.has(connection.source_node_id) && nodeIds.has(connection.target_node_id)) {
      const linked = outgoing.get(connection.source_node_id) ?? [];
      linked.push(connection.target_node_id);
      outgoing.set(connection.source_node_id, linked);
    }
  }
  const reachable = new Set<string>([entry]);
  const queue = [entry];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) {
      break;
    }
    for (const successor of outgoing.get(current) ?? []) {
      if (!reachable.has(successor)) {
        reachable.add(successor);
        queue.push(successor);
      }
    }
  }
  return reachable;
}

function reaches(graph: Map<string, string[]>, start: string, goal: string): boolean {
  if (start === goal) {
    return true;
  }
  const visited = new Set<string>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) {
      break;
    }
    for (const successor of graph.get(current) ?? []) {
      if (successor === goal) {
        return true;
      }
      if (!visited.has(successor)) {
        visited.add(successor);
        queue.push(successor);
      }
    }
  }
  return false;
}

/** Every flow problem of the work, in the backend's order, with element ids. */
export function collectFlowProblems(structure: WorkStructure): FlowProblem[] {
  const problems: FlowProblem[] = [];
  for (const step of structure.common_steps) {
    if (step.text.trim() === "") {
      problems.push(problem("operation_blank", null, "node", [step.node_id]));
    }
  }
  const workNodeIds = new Set(structure.common_steps.map((step) => step.node_id));
  for (const entry of structure.scenarios) {
    for (const node of entry.nodes) {
      workNodeIds.add(node.node_id);
    }
  }

  for (const scenario of structure.scenarios) {
    if (scenario.excluded) {
      continue;
    }
    if (scenario.nodes.length === 0) {
      problems.push(
        problem("scenario_entry_missing", scenario.scenario_id, "scenario", [scenario.scenario_id]),
      );
      continue;
    }
    const reachable = reachableNodeIds(scenario);
    for (const node of scenario.nodes) {
      if (node.kind === "operation" && reachable.has(node.node_id) && node.text.trim() === "") {
        problems.push(problem("operation_blank", scenario.scenario_id, "node", [node.node_id]));
      }
    }
    const results = scenario.nodes.filter((node) => node.kind === "result");
    if (!results.some((node) => reachable.has(node.node_id))) {
      problems.push(
        problem("result_missing", scenario.scenario_id, "scenario", [scenario.scenario_id]),
      );
    }
    for (const node of results) {
      if (!reachable.has(node.node_id)) {
        problems.push(problem("result_unreachable", scenario.scenario_id, "node", [node.node_id]));
      }
    }

    const nodeIds = new Set(scenario.nodes.map((node) => node.node_id));
    const valid: InspectionConnection[] = [];
    for (const connection of scenario.connections) {
      const missing = [connection.source_node_id, connection.target_node_id].filter(
        (endpoint) => !nodeIds.has(endpoint),
      );
      if (missing.length === 0) {
        valid.push(connection);
        continue;
      }
      const problemType: FlowProblemType = missing.every((endpoint) => workNodeIds.has(endpoint))
        ? "connection_cross_scenario"
        : "connection_endpoint_invalid";
      problems.push(
        problem(problemType, scenario.scenario_id, "connection", [connection.connection_id]),
      );
    }
    const groups = new Map<string, string[]>();
    for (const connection of valid) {
      const key = `${connection.source_node_id} ${connection.source_option_id ?? ""}`;
      const group = groups.get(key) ?? [];
      group.push(connection.connection_id);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      if (group.length > 1) {
        problems.push(
          problem("connection_duplicate_successor", scenario.scenario_id, "connection", group),
        );
      }
    }
    const graph = new Map<string, string[]>();
    for (const connection of valid) {
      const linked = graph.get(connection.source_node_id) ?? [];
      linked.push(connection.target_node_id);
      graph.set(connection.source_node_id, linked);
    }
    const cycleIds = valid
      .filter((connection) => reaches(graph, connection.target_node_id, connection.source_node_id))
      .map((connection) => connection.connection_id);
    if (cycleIds.length > 0) {
      problems.push(problem("connection_cycle", scenario.scenario_id, "connection", cycleIds));
    }

    for (const node of scenario.nodes) {
      if (node.kind !== "decision") {
        continue;
      }
      const options = node.options ?? [];
      const texts = options.map((option) => normalizeSingleLine(option.text).toLowerCase());
      if ((node.question ?? "").trim() === "") {
        problems.push(
          problem("decision_question_blank", scenario.scenario_id, "node", [node.node_id]),
        );
      }
      if (options.length < 2) {
        problems.push(
          problem("decision_option_count", scenario.scenario_id, "node", [node.node_id]),
        );
      }
      if (texts.some((text) => text === "")) {
        problems.push(
          problem("decision_option_blank", scenario.scenario_id, "node", [node.node_id]),
        );
      }
      const seen = new Set<string>();
      let duplicate = false;
      for (const text of texts) {
        if (text === "") {
          continue;
        }
        if (seen.has(text)) {
          duplicate = true;
          break;
        }
        seen.add(text);
      }
      if (duplicate) {
        problems.push(
          problem("decision_option_duplicate", scenario.scenario_id, "node", [node.node_id]),
        );
      }
    }
  }
  return problems;
}

export type LocateTargets = { nodes: string[]; edges: string[] };

/** Structural shape shared by the flow and completion problem lists.

  Both lists carry the same locating fields, so the canvas and the gates
  accept either without caring which command produced the problem.
*/
export type ProblemLike = {
  problem_type: string;
  message_key?: string;
  params?: Record<string, string>;
  scenario_id?: string | null;
  element_kind: string;
  element_ids?: string[];
};

/** Canvas elements a problem locates: connections fit both endpoint nodes.

  Selecting only the edge would leave one end outside the viewport, so a
  connection problem returns every endpoint of every involved connection.
  A field or figure-group problem resolves to the nodes that carry the
  reference or the group, and work-level problems have no canvas target.
*/
export function locateTargets(structure: WorkStructure, problem: ProblemLike): LocateTargets {
  const elementIds = problem.element_ids ?? [];
  if (problem.element_kind === "connection") {
    const edgeIds = new Set(elementIds);
    const nodes = new Set<string>();
    for (const scenario of structure.scenarios) {
      for (const connection of scenario.connections) {
        if (edgeIds.has(connection.connection_id)) {
          nodes.add(connection.source_node_id);
          nodes.add(connection.target_node_id);
        }
      }
    }
    return { nodes: [...nodes], edges: [...elementIds] };
  }
  if (problem.element_kind === "field") {
    const fieldIds = new Set(elementIds);
    const nodes = new Set<string>();
    for (const step of structure.common_steps) {
      if (fieldIdsIn(step.text).some((fieldId) => fieldIds.has(fieldId))) {
        nodes.add(step.node_id);
      }
    }
    for (const scenario of structure.scenarios) {
      for (const node of scenario.nodes) {
        if (fieldIdsIn(node.text).some((fieldId) => fieldIds.has(fieldId))) {
          nodes.add(node.node_id);
        }
      }
    }
    return { nodes: [...nodes], edges: [] };
  }
  if (problem.element_kind === "figure_group") {
    const groupIds = new Set(elementIds);
    const nodes: string[] = [];
    for (const step of structure.common_steps) {
      if ((step.figure_groups ?? []).some((group) => groupIds.has(group.group_id))) {
        nodes.push(step.node_id);
      }
    }
    for (const scenario of structure.scenarios) {
      for (const node of scenario.nodes) {
        if ((node.figure_groups ?? []).some((group) => groupIds.has(group.group_id))) {
          nodes.push(node.node_id);
        }
      }
    }
    return { nodes, edges: [] };
  }
  if (problem.element_kind === "work") {
    return { nodes: [], edges: [] };
  }
  return { nodes: [...elementIds], edges: [] };
}

/** Completion gate reused by ticket 22: flow problems block completion and
  expand the problem list; the backend re-validates saved data on its own.
  The parameter stays structural so the completion command can feed the
  flow-typed subset of its own problem list through the same gate. */
export function guardCompletionByFlowProblems(
  problems: ReadonlyArray<ProblemLike>,
  expandProblemList: () => void,
): boolean {
  if (problems.length > 0) {
    expandProblemList();
    return true;
  }
  return false;
}
