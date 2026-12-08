import type { CompletionProblem } from "../api/inspectionWork";
import type { CompletionContext } from "./inspectionCompletion";
import { completionContext } from "./inspectionCompletion";
import type { WorkStructure } from "./inspectionCanvasLayout";
import { locateTargets, type ProblemLike } from "./inspectionFlowProblems";
/** One unified 檢測作業問題 (tickets 02, 03).

  The live flow rules and the last completion attempt report the same
  structural gaps in different shapes. The unified list owns one identity and
  one order so the toolbar badge counts each real problem once; the source
  record stays attached for the locate action the inspector triggers.
*/

/** The common locating shape of a flow problem and a completion gap. */
export type WorkProblemLike = ProblemLike & {
  message_key: string;
  params?: Record<string, string>;
};

export type InspectionWorkProblem = {
  /** Stable identity: problem type, scenario, element kind and element set. */
  id: string;
  /** Where the problem was reported; a live duplicate wins over its gap. */
  origin: "flow" | "completion";
  problem: WorkProblemLike;
  /** Where the inspector fixes it: flow problems always belong to the canvas. */
  context: CompletionContext;
};

/** Stable identity of one problem.

  `params` stay out on purpose: the message text of the same problem can be
  translated or carry a display name without becoming a second problem.
  Completion gaps may repeat a scenario id with a different problem type or
  element set; both are already part of the identity.
*/
export function inspectionWorkProblemId(problem: WorkProblemLike): string {
  const elementIds = [...(problem.element_ids ?? [])].sort();
  return [
    problem.problem_type,
    problem.scenario_id ?? "",
    problem.element_kind,
    elementIds.join(","),
  ].join("\u0000");
}

/** One ordered, deduplicated list of live problems and completion gaps.

  Live flow problems come first because they are recomputed from the current
  structure; completion gaps the flow list already reports are dropped, and
  the rest keep the backend's order. Both lists are also deduplicated inside
  themselves so a single identity is never counted twice.
*/
export function composeInspectionWorkProblems(
  flowProblems: readonly WorkProblemLike[],
  completionProblems: readonly CompletionProblem[],
): InspectionWorkProblem[] {
  const problems: InspectionWorkProblem[] = [];
  const seen = new Set<string>();

  function add(origin: InspectionWorkProblem["origin"], problem: WorkProblemLike): void {
    const id = inspectionWorkProblemId(problem);
    if (seen.has(id)) {
      return;
    }
    seen.add(id);
    problems.push({
      id,
      origin,
      problem,
      context: origin === "flow" ? "canvas" : completionContext(problem as CompletionProblem),
    });
  }

  for (const problem of flowProblems) {
    add("flow", problem);
  }
  for (const problem of completionProblems) {
    add("completion", problem);
  }
  return problems;
}

/** True when the canvas can select an element of this problem today.

  Node, connection, scenario-frame, field-reference and figure-group elements
  have a canvas reference. Work-level gaps have no canvas node, so they
  resolve to no target; stale references also stay readable instead of
  pretending to locate something. Ticket 03 routes field and section gaps on
  their own paths and only canvas targets use this guard.
*/
export function hasCanvasTarget(structure: WorkStructure, problem: WorkProblemLike): boolean {
  if (!["scenario", "node", "connection", "field", "figure_group"].includes(problem.element_kind)) {
    return false;
  }
  const targets = locateTargets(structure, problem);
  return targets.nodes.length > 0 || targets.edges.length > 0;
}

/** Where one click on a problem sends the inspector (ticket 03).

  Canvas, figure and scenario problems keep the existing canvas locate path.
  Field problems move to the fields tab, and the work-level tools, judgment
  and period gaps move to their section inside the other tab. Judgment is
  matched before element kind: a scenario-level judgment gap is not a canvas
  target even though its element kind is `scenario`.
*/
export type WorkProblemTarget =
  | { kind: "canvas" }
  | { kind: "field"; fieldId: string; scenarioId: string | null }
  | {
      kind: "section";
      section: "tools" | "judgment" | "period";
      problemType: WorkProblemLike["problem_type"];
    }
  | { kind: "none" };

const CANVAS_ELEMENT_KINDS = ["scenario", "node", "connection", "figure_group"];

/** The destination of one problem, independent of the current data. */
export function workProblemTarget(problem: WorkProblemLike): WorkProblemTarget {
  if (problem.problem_type.startsWith("judgment_")) {
    return { kind: "section", section: "judgment", problemType: problem.problem_type };
  }
  if (problem.problem_type === "tools_unconfirmed") {
    return { kind: "section", section: "tools", problemType: problem.problem_type };
  }
  if (problem.problem_type === "period_missing" || problem.problem_type === "period_invalid") {
    return { kind: "section", section: "period", problemType: problem.problem_type };
  }
  if (problem.problem_type === "field_value_missing") {
    const fieldId = problem.element_ids?.[0];
    if (fieldId === undefined || fieldId === "") {
      return { kind: "none" };
    }
    return { kind: "field", fieldId, scenarioId: problem.scenario_id ?? null };
  }
  if (CANVAS_ELEMENT_KINDS.includes(problem.element_kind)) {
    return { kind: "canvas" };
  }
  return { kind: "none" };
}

/** Whether this problem has a place the inspector can actually fix it now.

  A canvas target still needs a real node or edge. Field, tools, judgment and
  period targets are navigable by identity; a stale reference resolves to no
  marker and only leaves the destination tab open. Everything else (work-level
  gaps such as `scenario_missing`) stays readable but not clickable.
*/
export function hasWorkProblemTarget(structure: WorkStructure, problem: WorkProblemLike): boolean {
  const target = workProblemTarget(problem);
  if (target.kind === "canvas") {
    return hasCanvasTarget(structure, problem);
  }
  return target.kind !== "none";
}

/** The field scope a field problem must focus.

  The backend resolves a referenced field id against the common definitions
  first and only then against the owning scenario's definitions, so a scenario
  node referencing a common field is still a common field. Undefined field
  data (still loading) or a field that no longer exists resolves to no guess.
*/
export type FieldNavigationScope =
  { kind: "common" } | { kind: "scenario"; scenarioId: string } | null;

type FieldDefinitions = {
  common_fields?: readonly { field_id: string }[];
  scenario_fields?: readonly {
    scenario_id: string;
    fields?: readonly { field_id: string }[];
  }[];
};

export function fieldNavigationScope(
  fields: FieldDefinitions | undefined,
  fieldId: string,
  scenarioId: string | null,
): FieldNavigationScope {
  if (fields === undefined) {
    return null;
  }
  if ((fields.common_fields ?? []).some((field) => field.field_id === fieldId)) {
    return { kind: "common" };
  }
  if (scenarioId === null) {
    return null;
  }
  const group = (fields.scenario_fields ?? []).find(
    (scenario) => scenario.scenario_id === scenarioId,
  );
  if ((group?.fields ?? []).some((field) => field.field_id === fieldId)) {
    return { kind: "scenario", scenarioId };
  }
  return null;
}
