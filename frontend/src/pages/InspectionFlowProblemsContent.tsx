import { useTranslation } from "react-i18next";

import type { WorkStructure } from "./inspectionCanvasLayout";
import type { FlowProblem } from "./inspectionFlowProblems";

/** Flow problems shown inside the toolbar popover (ticket 05).

  The list no longer occupies the right panel: the toolbar count button owns
  the open state, and every item keeps its readable reason plus scenario
  context. Clicking an item locates its canvas element; the toolbar closes the
  popover afterwards. `listMaxHeight` clamps long lists to a share of the
  canvas height so the popover never runs into the header.
*/
export function InspectionFlowProblemsContent({
  structure,
  problems,
  listMaxHeight,
  onLocate,
}: {
  structure: WorkStructure;
  problems: FlowProblem[];
  /** Pixel clamp measured from the canvas by the toolbar. */
  listMaxHeight?: number;
  onLocate: (problem: FlowProblem) => void;
}) {
  const { t } = useTranslation();

  function contextLabel(scenarioId: string | null | undefined): string {
    if (scenarioId === null || scenarioId === undefined) {
      return t("inspectionWork.flow.commonStepContext");
    }
    const scenario = structure.scenarios.find((entry) => entry.scenario_id === scenarioId);
    const name = scenario?.name.trim() ?? "";
    return name === "" ? t("inspectionWork.canvas.unnamedScenario") : name;
  }

  return (
    <div
      role="dialog"
      aria-label={t("inspectionWork.flow.listTitle")}
      className="inspection-flow-problems inspection-flow-problems--popover"
    >
      {problems.length === 0 ? (
        <p>{t("inspectionWork.flow.empty")}</p>
      ) : (
        <>
          <p>{t("inspectionWork.flow.blockedHint")}</p>
          <ul
            className="inspection-flow-problems__list"
            style={listMaxHeight === undefined ? undefined : { maxHeight: listMaxHeight }}
          >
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
    </div>
  );
}
