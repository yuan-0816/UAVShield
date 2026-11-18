import { describe, expect, it, vi } from "vitest";

import type { InspectionCanvasNode, InspectionConnection } from "../api/inspectionWork";
import type { CanvasScenario, WorkStructure } from "./inspectionCanvasLayout";
import {
  collectFlowProblems,
  guardCompletionByFlowProblems,
  locateTargets,
} from "./inspectionFlowProblems";

function scenario(partial: Partial<CanvasScenario> & { scenario_id: string }): CanvasScenario {
  return {
    name: "",
    fields: {},
    field_values: {},
    excluded: false,
    nodes: [],
    connections: [],
    answers: {},
    ...partial,
  };
}

function operation(nodeId: string, text = ""): InspectionCanvasNode {
  return { node_id: nodeId, kind: "operation", text };
}

function result(
  nodeId: string,
  resultType: "pass" | "fail" | "not_applicable" = "pass",
): InspectionCanvasNode {
  return { node_id: nodeId, kind: "result", text: "", result_type: resultType };
}

function link(
  connectionId: string,
  source: string,
  target: string,
  sourceOptionId: string | null = null,
): InspectionConnection {
  return {
    connection_id: connectionId,
    source_node_id: source,
    target_node_id: target,
    source_handle: "right",
    target_handle: "left",
    source_option_id: sourceOptionId,
  };
}

describe("流程問題計算", () => {
  it("空白入口、空白共用步驟與空情境回報可定位問題", () => {
    const structure: WorkStructure = {
      common_steps: [operation("step-1", "  ")],
      scenarios: [
        scenario({
          scenario_id: "scenario-1",
          nodes: [operation("entry-1", " "), result("result-1")],
          connections: [link("conn-1", "entry-1", "result-1")],
        }),
        scenario({ scenario_id: "scenario-2" }),
      ],
    };

    const problems = collectFlowProblems(structure);

    expect(problems.map((problem) => problem.problem_type)).toEqual([
      "operation_blank",
      "operation_blank",
      "scenario_entry_missing",
    ]);
    expect(problems[0]).toMatchObject({
      message_key: "inspectionWork.flow.operationBlank",
      scenario_id: null,
      element_kind: "node",
      element_ids: ["step-1"],
    });
    expect(problems[1]).toMatchObject({
      scenario_id: "scenario-1",
      element_kind: "node",
      element_ids: ["entry-1"],
    });
    expect(problems[2]).toMatchObject({
      message_key: "inspectionWork.flow.entryMissing",
      scenario_id: "scenario-2",
      element_kind: "scenario",
      element_ids: ["scenario-2"],
    });
  });

  it("未接結果與孤立結果回報結果可到達性問題", () => {
    const structure: WorkStructure = {
      common_steps: [],
      scenarios: [
        scenario({
          scenario_id: "scenario-1",
          nodes: [operation("entry-1", "查驗文件"), operation("op-1", "查驗設定")],
          connections: [link("conn-1", "entry-1", "op-1")],
        }),
        scenario({
          scenario_id: "scenario-2",
          nodes: [operation("entry-2", "查驗文件"), result("result-2")],
        }),
      ],
    };

    const problems = collectFlowProblems(structure);

    expect(
      problems.map((problem) => [problem.problem_type, problem.scenario_id, problem.element_ids]),
    ).toEqual([
      ["result_missing", "scenario-1", ["scenario-1"]],
      ["result_missing", "scenario-2", ["scenario-2"]],
      ["result_unreachable", "scenario-2", ["result-2"]],
    ]);
    expect(problems[0]).toMatchObject({
      message_key: "inspectionWork.flow.resultMissing",
      element_kind: "scenario",
    });
    expect(problems[2]).toMatchObject({
      message_key: "inspectionWork.flow.resultUnreachable",
      element_kind: "node",
    });
  });

  it("判斷問題與選項不足、空白、重複回報在判斷節點上", () => {
    const structure: WorkStructure = {
      common_steps: [],
      scenarios: [
        scenario({
          scenario_id: "scenario-1",
          nodes: [
            operation("entry-1", "查驗文件"),
            {
              node_id: "decision-1",
              kind: "decision",
              text: "",
              question: "  ",
              options: [
                { option_id: "opt-1", text: "" },
                { option_id: "opt-2", text: " Wi-Fi " },
                { option_id: "opt-3", text: "wi-fi" },
              ],
            },
            {
              node_id: "decision-2",
              kind: "decision",
              text: "",
              question: "選擇哪個測項",
              options: [{ option_id: "opt-4", text: "唯一選項" }],
            },
            result("result-1"),
          ],
          connections: [
            link("conn-1", "entry-1", "decision-1"),
            link("conn-2", "decision-1", "decision-2", "opt-2"),
            link("conn-3", "decision-1", "result-1", "opt-1"),
          ],
        }),
      ],
    };

    const problems = collectFlowProblems(structure);

    expect(problems.map((problem) => [problem.problem_type, problem.element_ids])).toEqual([
      ["decision_question_blank", ["decision-1"]],
      ["decision_option_blank", ["decision-1"]],
      ["decision_option_duplicate", ["decision-1"]],
      ["decision_option_count", ["decision-2"]],
    ]);
    expect(problems[3]).toMatchObject({
      message_key: "inspectionWork.flow.decisionOptionCount",
      element_kind: "node",
    });
  });

  it("循環、跨情境連線與重複後續回報在連線上", () => {
    const structure: WorkStructure = {
      common_steps: [operation("step-1", "查驗文件")],
      scenarios: [
        scenario({
          scenario_id: "scenario-1",
          nodes: [
            operation("entry-1", "查驗甲"),
            operation("op-a", "查驗乙"),
            operation("op-b", "查驗丙"),
          ],
          connections: [
            link("conn-dup-a", "entry-1", "op-a"),
            link("conn-dup-b", "entry-1", "op-b"),
            link("conn-cycle-a", "op-a", "op-b"),
            link("conn-cycle-b", "op-b", "op-a"),
          ],
        }),
        scenario({
          scenario_id: "scenario-2",
          nodes: [operation("entry-2", "查驗丁")],
          connections: [
            link("conn-cross", "entry-2", "entry-1"),
            link("conn-dangling", "entry-2", "ghost-9"),
          ],
        }),
      ],
    };

    const problems = collectFlowProblems(structure);

    expect(
      problems.map((problem) => [problem.problem_type, problem.scenario_id, problem.element_ids]),
    ).toEqual([
      ["result_missing", "scenario-1", ["scenario-1"]],
      ["connection_duplicate_successor", "scenario-1", ["conn-dup-a", "conn-dup-b"]],
      ["connection_cycle", "scenario-1", ["conn-cycle-a", "conn-cycle-b"]],
      ["result_missing", "scenario-2", ["scenario-2"]],
      ["connection_cross_scenario", "scenario-2", ["conn-cross"]],
      ["connection_endpoint_invalid", "scenario-2", ["conn-dangling"]],
    ]);
    expect(problems[1]).toMatchObject({
      message_key: "inspectionWork.flow.connectionDuplicateSuccessor",
      element_kind: "connection",
    });
    expect(problems[4]).toMatchObject({
      message_key: "inspectionWork.flow.connectionCrossScenario",
    });
  });

  it("移出本次檢測的情境不參與問題計算", () => {
    const structure: WorkStructure = {
      common_steps: [],
      scenarios: [scenario({ scenario_id: "scenario-1", excluded: true })],
    };

    expect(collectFlowProblems(structure)).toEqual([]);
  });
});

describe("問題定位目標", () => {
  const structure: WorkStructure = {
    common_steps: [],
    scenarios: [
      scenario({
        scenario_id: "scenario-1",
        nodes: [operation("entry-1", "查驗"), operation("op-a", "查驗"), operation("op-b", "查驗")],
        connections: [link("conn-1", "entry-1", "op-a"), link("conn-2", "op-a", "op-b")],
      }),
    ],
  };

  it("節點問題定位到該節點", () => {
    const locate = locateTargets(structure, {
      problem_type: "operation_blank",
      message_key: "inspectionWork.flow.operationBlank",
      scenario_id: "scenario-1",
      element_kind: "node",
      element_ids: ["op-a"],
    });
    expect(locate).toEqual({ nodes: ["op-a"], edges: [] });
  });

  it("情境問題定位到情境框", () => {
    const locate = locateTargets(structure, {
      problem_type: "scenario_entry_missing",
      message_key: "inspectionWork.flow.entryMissing",
      scenario_id: "scenario-1",
      element_kind: "scenario",
      element_ids: ["scenario-1"],
    });
    expect(locate).toEqual({ nodes: ["scenario-1"], edges: [] });
  });

  it("連線問題同時定位來源與目標兩端", () => {
    const locate = locateTargets(structure, {
      problem_type: "connection_cycle",
      message_key: "inspectionWork.flow.connectionCycle",
      scenario_id: "scenario-1",
      element_kind: "connection",
      element_ids: ["conn-1", "conn-2"],
    });
    expect(locate.edges).toEqual(["conn-1", "conn-2"]);
    expect(locate.nodes.sort()).toEqual(["entry-1", "op-a", "op-b"]);
  });
});

describe("完成檢測的流程問題閘門", () => {
  it("仍有問題時展開清單並回報阻擋", () => {
    const expand = vi.fn();
    const blocked = guardCompletionByFlowProblems(
      [
        {
          problem_type: "result_missing",
          message_key: "inspectionWork.flow.resultMissing",
          scenario_id: "scenario-1",
          element_kind: "scenario",
          element_ids: ["scenario-1"],
        },
      ],
      expand,
    );

    expect(blocked).toBe(true);
    expect(expand).toHaveBeenCalledTimes(1);
  });

  it("沒有問題時不展開清單也不阻擋", () => {
    const expand = vi.fn();

    expect(guardCompletionByFlowProblems([], expand)).toBe(false);
    expect(expand).not.toHaveBeenCalled();
  });
});
