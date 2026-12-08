import { useTranslation } from "react-i18next";

import type { InspectionFieldsResponse } from "../api/inspectionWork";
import type { WorkStructure } from "./inspectionCanvasLayout";
import type { InspectionWorkProblem } from "./inspectionWorkProblems";
import { hasWorkProblemTarget } from "./inspectionWorkProblems";

/** Every 檢測作業問題 shown inside the toolbar popover (tickets 02, 03).

  The list mixes live flow problems with the gaps of the last completion
  attempt; each identity appears once. Every item keeps its readable reason
  plus scenario context. Canvas problems locate their element, field problems
  move to the fields tab and tools/judgment/period gaps to their section in
  the other tab; the toolbar closes the popover after any successful
  navigation. Problems without a fix location stay readable but static.
  `listMaxHeight` clamps long lists to a share of the canvas height so the
  popover never runs into the header.
*/
export function InspectionWorkProblemsContent({
  structure,
  fields,
  problems,
  listMaxHeight,
  onLocate,
}: {
  structure: WorkStructure;
  /** Field definitions used to decide whether a field target still exists. */
  fields?: InspectionFieldsResponse;
  problems: InspectionWorkProblem[];
  /** Pixel clamp measured from the canvas by the toolbar. */
  listMaxHeight?: number;
  onLocate: (problem: InspectionWorkProblem) => void;
}) {
  const { t } = useTranslation();

  function contextLabel(problem: InspectionWorkProblem): string {
    if (problem.problem.element_kind === "work") {
      return t("inspectionWork.complete.workContext");
    }
    const scenarioId = problem.problem.scenario_id;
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
      aria-label={t("inspectionWork.workProblems.listTitle")}
      className="inspection-flow-problems inspection-flow-problems--popover"
    >
      {problems.length === 0 ? (
        <p>{t("inspectionWork.workProblems.empty")}</p>
      ) : (
        <>
          <p>{t("inspectionWork.workProblems.blockedHint")}</p>
          <ul
            className="inspection-flow-problems__list"
            style={listMaxHeight === undefined ? undefined : { maxHeight: listMaxHeight }}
          >
            {problems.map((entry) => {
              const message = t(entry.problem.message_key, entry.problem.params ?? {});
              const where = contextLabel(entry);
              return (
                <li key={entry.id}>
                  {hasWorkProblemTarget(structure, entry.problem, fields) ? (
                    <button
                      type="button"
                      className="inspection-flow-problems__item"
                      onClick={() => onLocate(entry)}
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
        </>
      )}
    </div>
  );
}
