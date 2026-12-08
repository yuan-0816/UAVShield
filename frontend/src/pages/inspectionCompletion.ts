import type { CompletionProblem } from "../api/inspectionWork";

/** Where a completion gap is fixed (ticket 02).

  The completion command returns every gap of the saved work in one list; the
  client routes each problem type to the place where the inspector fixes it:
  the canvas (including the figure groups inside its nodes), the tools
  section, the judgment section or the period section. The unified toolbar
  list keeps this destination on every completion gap so ticket 03 can
  navigate to it; today only canvas targets are actionable.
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

/** The destination of one completion gap; the unified toolbar list owns it. */
export function completionContext(problem: CompletionProblem): CompletionContext {
  return CONTEXTS[problem.problem_type];
}
