import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { normalizeWorkStructure, type CanvasScenario } from "./inspectionCanvasLayout";
import {
  computeWorkingResult,
  judgmentMissing,
  scenarioReachedResult,
  type WorkJudgment,
} from "./inspectionJudgment";

function operation(nodeId: string): InspectionCanvasNode {
  return { node_id: nodeId, kind: "operation", text: "步驟" };
}

function decision(nodeId: string): InspectionCanvasNode {
  return {
    node_id: nodeId,
    kind: "decision",
    text: "",
    question: "是否通過",
    options: [
      { option_id: "o1", text: "甲" },
      { option_id: "o2", text: "乙" },
    ],
  };
}

function result(nodeId: string, resultType: "pass" | "fail" | "not_applicable", text: string) {
  return { node_id: nodeId, kind: "result", text, result_type: resultType } as const;
}

function link(
  connectionId: string,
  source: string,
  target: string,
  sourceOptionId: string | null = null,
): NonNullable<InspectionScenario["connections"]>[number] {
  return {
    connection_id: connectionId,
    source_node_id: source,
    target_node_id: target,
    source_handle: "right",
    target_handle: "left",
    source_option_id: sourceOptionId,
  };
}

function scenarioOf(
  nodes: InspectionCanvasNode[],
  connections: InspectionScenario["connections"],
  answers: Record<string, string> = {},
  options: { excluded?: boolean; name?: string; scenarioId?: string } = {},
): CanvasScenario {
  const structure = normalizeWorkStructure({
    common_steps: [],
    scenarios: [
      {
        scenario_id: options.scenarioId ?? "s1",
        name: options.name ?? "情境",
        excluded: options.excluded ?? false,
        nodes,
        connections,
        answers,
      },
    ],
  });
  const first = structure.scenarios[0];
  if (first === undefined) {
    throw new Error("scenario missing");
  }
  return first;
}

function judgment(conditionValues: Record<string, boolean>, notApplicable = false): WorkJudgment {
  return { conditionValues, notApplicable };
}

describe("工作中結果計算", () => {
  it("AND 需要全部條件成立, OR 只要任一條件成立", () => {
    expect(computeWorkingResult(["a", "b"], "AND", judgment({}))).toBe("fail");
    expect(computeWorkingResult(["a", "b"], "AND", judgment({ "0": true }))).toBe("fail");
    expect(computeWorkingResult(["a", "b"], "AND", judgment({ "0": true, "1": true }))).toBe(
      "pass",
    );
    expect(computeWorkingResult(["a", "b"], "OR", judgment({}))).toBe("fail");
    expect(computeWorkingResult(["a", "b"], "OR", judgment({ "1": true }))).toBe("pass");
    expect(computeWorkingResult(["a", "b"], "OR", judgment({ "0": false, "1": false }))).toBe(
      "fail",
    );
  });

  it("本作業不適用獨立成立, 不被 AND/OR 推導", () => {
    expect(computeWorkingResult(["a", "b"], "AND", judgment({}, true))).toBe("not_applicable");
    expect(computeWorkingResult(["a", "b"], "OR", judgment({ "0": true }, true))).toBe(
      "not_applicable",
    );
  });
});

describe("情境有效路徑到達結果", () => {
  it("已回答路徑到達結果時回傳該結果", () => {
    const scenario = scenarioOf(
      [operation("n1"), decision("n2"), result("n3", "not_applicable", "不測")],
      [link("c1", "n1", "n2"), link("c2", "n2", "n3", "o1")],
      { n2: "o1" },
    );
    expect(scenarioReachedResult(scenario)).toEqual({
      resultType: "not_applicable",
      text: "不測",
      nodeId: "n3",
    });
  });

  it("判斷未回答或缺少分支時路徑未完成", () => {
    const unanswered = scenarioOf(
      [operation("n1"), decision("n2"), result("n3", "pass", "通過")],
      [link("c1", "n1", "n2"), link("c2", "n2", "n3", "o1")],
    );
    expect(scenarioReachedResult(unanswered)).toBeNull();

    const broken = scenarioOf([operation("n1"), decision("n2")], [link("c1", "n1", "n2")], {
      n2: "o1",
    });
    expect(scenarioReachedResult(broken)).toBeNull();
  });
});

describe("判定缺漏", () => {
  const completeNa = () =>
    scenarioOf(
      [operation("n1"), decision("n2"), result("n3", "not_applicable", "本案不測")],
      [link("c1", "n1", "n2"), link("c2", "n2", "n3", "o1")],
      { n2: "o1" },
    );

  it("勾選不適用時要求至少一個參與情境", () => {
    expect(judgmentMissing(["a"], "AND", judgment({}, true), [])).toEqual([
      { kind: "no_scenario" },
    ]);
    const movedOut = scenarioOf([operation("n1")], [], {}, { excluded: true });
    expect(judgmentMissing(["a"], "AND", judgment({}, true), [movedOut])).toEqual([
      { kind: "no_scenario" },
    ]);
  });

  it("勾選不適用時逐情境列出未到不適用的具體原因", () => {
    const pending = scenarioOf(
      [operation("n1"), decision("n2"), result("n3", "not_applicable", "不測")],
      [link("c1", "n1", "n2"), link("c2", "n2", "n3", "o1")],
      {},
      { name: "甲情境" },
    );
    expect(judgmentMissing(["a"], "AND", judgment({}, true), [pending])).toEqual([
      { kind: "scenario_pending", scenarioId: "s1" },
    ]);

    const reachedPass = scenarioOf(
      [operation("n1"), result("n2", "pass", "通過")],
      [link("c1", "n1", "n2")],
      {},
      { name: "乙情境" },
    );
    expect(judgmentMissing(["a"], "AND", judgment({}, true), [reachedPass])).toEqual([
      { kind: "scenario_other_result", scenarioId: "s1", resultType: "pass" },
    ]);

    const blank = scenarioOf(
      [operation("n1"), result("n2", "not_applicable", "  ")],
      [link("c1", "n1", "n2")],
      {},
      { name: "丙情境" },
    );
    expect(judgmentMissing(["a"], "AND", judgment({}, true), [blank])).toEqual([
      { kind: "scenario_blank", scenarioId: "s1" },
    ]);

    expect(judgmentMissing(["a"], "AND", judgment({}, true), [completeNa()])).toEqual([]);
  });

  it("一般條件模式列出未勾選條件數與單情境不一致", () => {
    expect(judgmentMissing(["a", "b"], "AND", judgment({ "0": true }), [])).toEqual([
      { kind: "unchecked_conditions", count: 1 },
    ]);
    expect(judgmentMissing(["a", "b"], "AND", judgment({ "0": true, "1": true }), [])).toEqual([]);
    // OR 邏輯下未勾選是合法輸入，不構成缺漏。
    expect(judgmentMissing(["a", "b"], "OR", judgment({}), [])).toEqual([]);

    const reachedPass = scenarioOf(
      [operation("n1"), result("n2", "pass", "通過")],
      [link("c1", "n1", "n2")],
    );
    expect(judgmentMissing(["a", "b"], "AND", judgment({ "0": true }), [reachedPass])).toEqual([
      { kind: "unchecked_conditions", count: 1 },
      { kind: "single_mismatch", scenarioId: "s1" },
    ]);
    expect(
      judgmentMissing(["a", "b"], "AND", judgment({ "0": true, "1": true }), [reachedPass]),
    ).toEqual([]);

    // 多情境不要求個別結果與作業判定一致。
    const reachedFail = scenarioOf(
      [operation("n1"), result("n2", "fail", "未通過")],
      [link("c1", "n1", "n2")],
      {},
      { scenarioId: "s2" },
    );
    expect(
      judgmentMissing(["a", "b"], "AND", judgment({ "0": true, "1": true }), [
        reachedPass,
        reachedFail,
      ]),
    ).toEqual([]);
  });
});
