import { useTranslation } from "react-i18next";

import type { CompletionProblem } from "../api/inspectionWork";
import type { WorkStructure } from "./inspectionCanvasLayout";

/** Completion gaps of one blocked completion attempt (ticket 22).

  Flow problems stay in the flow problem list, which the gate already
  expands; this list shows the remaining gaps with their scenario
  context, and every canvas element locates itself when clicked.
*/
export function InspectionCompletionProblemList({
  structure,
  problems,
  count,
  onLocate,
}: {
  structure: WorkStructure;
  problems: CompletionProblem[];
  /** Total gaps of the attempt, including the ones shown elsewhere. */
  count: number;
  onLocate: (problem: CompletionProblem) => void;
}) {
  const { t } = useTranslation();
  if (problems.length === 0) {
    return null;
  }

  function contextLabel(problem: CompletionProblem): string {
    if (problem.element_kind === "work") {
      return t("inspectionWork.complete.workContext");
    }
    if (problem.scenario_id === null || problem.scenario_id === undefined) {
      return t("inspectionWork.flow.commonStepContext");
    }
    const scenario = structure.scenarios.find((entry) => entry.scenario_id === problem.scenario_id);
    const name = scenario?.name.trim() ?? "";
    return name === "" ? t("inspectionWork.canvas.unnamedScenario") : name;
  }

  return (
    <section
      aria-label={t("inspectionWork.complete.problemsTitle")}
      className="inspection-flow-problems"
    >
      <div className="inspection-flow-problems__header">
        <h4>{t("inspectionWork.complete.problemsTitle")}</h4>
      </div>
      <p>{t("inspectionWork.complete.blocked", { count })}</p>
      <ul>
        {problems.map((problem, index) => {
          const message = t(problem.message_key, problem.params ?? {});
          const where = contextLabel(problem);
          const key = `${problem.problem_type}-${(problem.element_ids ?? []).join("-")}-${index}`;
          // Work-level gaps (no scenario, no node) have no canvas target.
          const locatable = problem.element_kind !== "work";
          return (
            <li key={key}>
              {locatable ? (
                <button
                  type="button"
                  className="inspection-flow-problems__item"
                  onClick={() => onLocate(problem)}
                >
                  <span>{message}</span>
                  <span className="inspection-flow-problems__where">{where}</span>
                </button>
              ) : (
                <div className="inspection-flow-problems__item inspection-flow-problems__item--static">
                  <span>{message}</span>
                  <span className="inspection-flow-problems__where">{where}</span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
