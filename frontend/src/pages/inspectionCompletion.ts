import type { CompletionProblem } from "../api/inspectionWork";

/** Contexts a completion gap is displayed in (ticket 22).

  The completion command returns every gap of the saved work in one list;
  the client routes each problem type to the place where the inspector
  fixes it: the canvas (including the figure groups inside its nodes),
  the tools section, the judgment section or the period section.
*/

export type CompletionContext = "canvas" | "figure" | "tools" | "judgment" | "period";

const CONTEXTS: Record<CompletionProblem["problem_type"], CompletionContext> = {
  scenario_entry_missing: "canvas",
  operation_blank: "canvas",
  result_missing: "canvas",
  result_unreachable: "canvas",
  connection_cycle: "canvas",
  connection_cross_scenario: "canvas",
  connection_endpoint_invalid: "canvas",
  connection_duplicate_successor: "canvas",
  decision_question_blank: "canvas",
  decision_option_count: "canvas",
  decision_option_blank: "canvas",
  decision_option_duplicate: "canvas",
  scenario_missing: "canvas",
  scenario_name_blank: "canvas",
  scenario_name_duplicate: "canvas",
  active_path_incomplete: "canvas",
  result_description_blank: "canvas",
  field_value_missing: "canvas",
  tools_unconfirmed: "tools",
  period_missing: "period",
  period_invalid: "period",
  figure_caption_required: "figure",
  figure_reference_unresolved: "figure",
  judgment_na_scenario_required: "judgment",
  judgment_na_path_incomplete: "judgment",
  judgment_na_result_pass: "judgment",
  judgment_na_result_fail: "judgment",
  judgment_na_result_blank: "judgment",
  judgment_single_mismatch: "judgment",
};

/** The subset the live flow problem list already displays (ticket 08). */
const FLOW_TYPES: ReadonlySet<string> = new Set([
  "scenario_entry_missing",
  "operation_blank",
  "result_missing",
  "result_unreachable",
  "connection_cycle",
  "connection_cross_scenario",
  "connection_endpoint_invalid",
  "connection_duplicate_successor",
  "decision_question_blank",
  "decision_option_count",
  "decision_option_blank",
  "decision_option_duplicate",
]);

export function completionContext(problem: CompletionProblem): CompletionContext {
  return CONTEXTS[problem.problem_type];
}

/** True for the problems the live flow problem list also displays. */
export function isFlowCompletionProblem(problem: CompletionProblem): boolean {
  return FLOW_TYPES.has(problem.problem_type);
}

/** Gaps shown in the completion list: canvas and figure problems that the
    flow list does not already display on its own. */
export function completionListProblems(problems: CompletionProblem[]): CompletionProblem[] {
  return problems.filter((problem) => {
    const context = completionContext(problem);
    return (context === "canvas" || context === "figure") && !isFlowCompletionProblem(problem);
  });
}

export function completionProblemsIn(
  problems: CompletionProblem[],
  context: CompletionContext,
): CompletionProblem[] {
  return problems.filter((problem) => completionContext(problem) === context);
}
