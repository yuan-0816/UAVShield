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

  Work-level gaps and scenario-level gaps have no canvas node yet; the field
  and other-tab deep navigation is ticket 03, so they only become clickable
  when an existing canvas reference exists. Stale references resolve to no
  target and stay readable instead of pretending to locate something.
*/
export function hasCanvasTarget(structure: WorkStructure, problem: WorkProblemLike): boolean {
  if (!["node", "connection", "field", "figure_group"].includes(problem.element_kind)) {
    return false;
  }
  const targets = locateTargets(structure, problem);
  return targets.nodes.length > 0 || targets.edges.length > 0;
}
