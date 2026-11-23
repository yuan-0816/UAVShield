import type { InspectionResultType } from "../api/inspectionWork";
import type { CanvasScenario } from "./inspectionCanvasLayout";
import { computeScenarioPath } from "./inspectionActivePath";

/** Live judgment projection of one work (ticket 20).

  The working result mirrors the backend rule: the independent
  not-applicable choice wins, otherwise the bound test item's criteria are
  combined with AND/OR over the saved checkbox state (unchecked counts as
  not met). Missing items drive the panel reasons and the final result
  node; the formal result is only saved by the completion command.
*/

export type CriteriaLogic = "AND" | "OR";

export type WorkJudgment = {
  conditionValues: Record<string, boolean>;
  notApplicable: boolean;
};

export type JudgmentMissing =
  | { kind: "no_scenario" }
  | { kind: "unchecked_conditions"; count: number }
  | { kind: "scenario_pending"; scenarioId: string }
  | { kind: "scenario_other_result"; scenarioId: string; resultType: InspectionResultType }
  | { kind: "scenario_blank"; scenarioId: string }
  | { kind: "single_mismatch"; scenarioId: string };

export function computeWorkingResult(
  criteria: string[],
  criteriaLogic: CriteriaLogic,
  judgment: WorkJudgment,
): InspectionResultType {
  if (judgment.notApplicable) {
    return "not_applicable";
  }
  const met = criteria.map((_, index) => judgment.conditionValues[String(index)] === true);
  const combined = criteriaLogic === "AND" ? met.every(Boolean) : met.some(Boolean);
  return combined ? "pass" : "fail";
}

/** Result reached by the scenario's active path, or null while it is open. */
export function scenarioReachedResult(
  scenario: CanvasScenario,
): { resultType: InspectionResultType; text: string; nodeId: string } | null {
  const path = computeScenarioPath(scenario);
  const reached = scenario.nodes.find(
    (node) => node.kind === "result" && path.nodes[node.node_id] === "active",
  );
  const resultType = reached?.result_type ?? null;
  if (reached === undefined || resultType === null) {
    return null;
  }
  return { resultType, text: reached.text, nodeId: reached.node_id };
}

/** Reasons that currently block a legal not-applicable or consistent judgment. */
export function judgmentMissing(
  criteria: string[],
  criteriaLogic: CriteriaLogic,
  judgment: WorkJudgment,
  scenarios: CanvasScenario[],
): JudgmentMissing[] {
  const participating = scenarios.filter((scenario) => !scenario.excluded);
  const missing: JudgmentMissing[] = [];

  if (judgment.notApplicable) {
    if (participating.length === 0) {
      missing.push({ kind: "no_scenario" });
    }
    for (const scenario of participating) {
      const reached = scenarioReachedResult(scenario);
      if (reached === null) {
        missing.push({ kind: "scenario_pending", scenarioId: scenario.scenario_id });
      } else if (reached.resultType !== "not_applicable") {
        missing.push({
          kind: "scenario_other_result",
          scenarioId: scenario.scenario_id,
          resultType: reached.resultType,
        });
      } else if (reached.text.trim() === "") {
        missing.push({ kind: "scenario_blank", scenarioId: scenario.scenario_id });
      }
    }
    return missing;
  }

  const unchecked = criteria.filter(
    (_, index) => judgment.conditionValues[String(index)] !== true,
  ).length;
  // 規範條件核取方塊是已成立條件的記錄，未勾選只表示條件未成立，
  // 屬於 AND/OR 的正常輸入而不是缺漏；缺漏只列出尚無法判定的項目。
  if (unchecked > 0 && criteriaLogic === "AND" && criteria.length > 0) {
    missing.push({ kind: "unchecked_conditions", count: unchecked });
  }
  if (participating.length === 1) {
    const scenario = participating[0];
    if (scenario !== undefined) {
      const reached = scenarioReachedResult(scenario);
      if (reached !== null) {
        const working = computeWorkingResult(criteria, criteriaLogic, judgment);
        if (reached.resultType !== working) {
          missing.push({ kind: "single_mismatch", scenarioId: scenario.scenario_id });
        }
      }
    }
  }
  return missing;
}
