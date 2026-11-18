import { Button } from "antd";
import { useTranslation } from "react-i18next";

import type { WorkStructure } from "./inspectionCanvasLayout";
import type { FlowProblem } from "./inspectionFlowProblems";

/** On-demand flow problem list above the material area (ticket 08).

  Only the toolbar count button and the completion gate (ticket 22) change
  the expanded state; adding or editing structure never opens or closes the
  list by itself. Every item carries a readable reason plus its scenario
  context and locates its canvas element when clicked.
*/
export function InspectionFlowProblemList({
  structure,
  problems,
  expanded,
  onToggle,
  onLocate,
}: {
  structure: WorkStructure;
  problems: FlowProblem[];
  expanded: boolean;
  onToggle: () => void;
  onLocate: (problem: FlowProblem) => void;
}) {
  const { t } = useTranslation();
  if (!expanded) {
    return null;
  }

  function contextLabel(scenarioId: string | null | undefined): string {
    if (scenarioId === null || scenarioId === undefined) {
      return t("inspectionWork.flow.commonStepContext");
    }
    const scenario = structure.scenarios.find((entry) => entry.scenario_id === scenarioId);
    const name = scenario?.name.trim() ?? "";
    return name === "" ? t("inspectionWork.canvas.unnamedScenario") : name;
  }

  return (
    <section aria-label={t("inspectionWork.flow.listTitle")} className="inspection-flow-problems">
      <div className="inspection-flow-problems__header">
        <h4>{t("inspectionWork.flow.listTitle")}</h4>
        <Button size="small" autoInsertSpace={false} onClick={onToggle}>
          {t("inspectionWork.flow.listCollapse")}
        </Button>
      </div>
      {problems.length === 0 ? (
        <p>{t("inspectionWork.flow.empty")}</p>
      ) : (
        <>
          <p>{t("inspectionWork.flow.blockedHint")}</p>
          <ul>
            {problems.map((flowProblem, index) => (
              <li
                key={`${flowProblem.problem_type}-${flowProblem.element_kind}-${(flowProblem.element_ids ?? []).join("-")}-${index}`}
              >
                <button
                  type="button"
                  className="inspection-flow-problems__item"
                  onClick={() => onLocate(flowProblem)}
                >
                  <span>{t(flowProblem.message_key, flowProblem.params ?? {})}</span>
                  <span className="inspection-flow-problems__where">
                    {contextLabel(flowProblem.scenario_id)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
