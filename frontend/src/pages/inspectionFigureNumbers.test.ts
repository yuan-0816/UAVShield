import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode } from "../api/inspectionWork";
import type { CanvasScenario, WorkStructure } from "./inspectionCanvasLayout";
import { activeOperationIds, figureNumbers } from "./inspectionFigureNumbers";


function group(
  groupId: string,
  options: { used?: boolean; caption?: string } = {},
): NonNullable<InspectionCanvasNode["figure_groups"]>[number] {
  const used = options.used ?? true;
  return {
    group_id: groupId,
    caption: options.caption ?? "",
    usages: used ? [{ usage_id: `usage-${groupId}`, material_id: "material-1" }] : [],
  };
}

function operation(
  nodeId: string,
  groups: NonNullable<InspectionCanvasNode["figure_groups"]> = [],
  text = "",
): InspectionCanvasNode {
  return { node_id: nodeId, kind: "operation", text, figure_groups: groups };
}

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

function decisionScenario(): CanvasScenario {
  return scenario({
    scenario_id: "scenario-1",
    name: "第一情境",
    nodes: [
      operation("entry-1", [group("g3")]),
      {
        node_id: "decision-1",
        kind: "decision",
        question: "走哪條路",
        options: [
          { option_id: "opt-a", text: "A" },
          { option_id: "opt-b", text: "B" },
        ],
      },
      operation("op-a", [group("g4")]),
      operation("op-b", [group("g5")]),
      { node_id: "result-a", kind: "result", result_type: "pass" },
      { node_id: "result-b", kind: "result", result_type: "fail" },
    ],
    connections: [
      {
        connection_id: "link-1",
        source_node_id: "entry-1",
        target_node_id: "decision-1",
      },
      {
        connection_id: "link-2",
        source_node_id: "decision-1",
        target_node_id: "op-a",
        source_option_id: "opt-a",
      },
      {
        connection_id: "link-3",
        source_node_id: "decision-1",
        target_node_id: "op-b",
        source_option_id: "opt-b",
      },
      { connection_id: "link-4", source_node_id: "op-a", target_node_id: "result-a" },
      { connection_id: "link-5", source_node_id: "op-b", target_node_id: "result-b" },
    ],
    answers: { "decision-1": "opt-a" },
  });
}

function structure(): WorkStructure {
  return {
    common_steps: [operation("step-1", [group("g1"), group("g2", { used: false })])],
    scenarios: [
      decisionScenario(),
      scenario({
        scenario_id: "scenario-2",
        name: "第二情境",
        nodes: [operation("entry-2", [group("g6")]), { node_id: "result-2", kind: "result", result_type: "pass" }],
        connections: [{ connection_id: "link-6", source_node_id: "entry-2", target_node_id: "result-2" }],
      }),
      scenario({
        scenario_id: "scenario-3",
        name: "移出情境",
        excluded: true,
        nodes: [operation("entry-3", [group("g7")])],
      }),
    ],
  };
}

describe("圖號即時投影", () => {
  it("共用步驟優先、空圖組不佔號、只計算有效路徑與參與情境", () => {
    expect(figureNumbers(structure())).toEqual({
      g1: "1",
      g3: "2",
      g4: "3",
      g6: "4",
    });
  });

  it("情境重排後圖號立即更新", () => {
    const base = structure();
    const reordered: WorkStructure = {
      common_steps: base.common_steps,
      scenarios: [base.scenarios[1]!, base.scenarios[0]!, base.scenarios[2]!],
    };
    expect(figureNumbers(reordered)).toEqual({
      g1: "1",
      g6: "2",
      g3: "3",
      g4: "4",
    });
  });

  it("切換判斷答案後有效路徑改變並重新編號", () => {
    const base = structure();
    const switched: WorkStructure = {
      common_steps: base.common_steps,
      scenarios: [
        { ...base.scenarios[0]!, answers: { "decision-1": "opt-b" } },
        base.scenarios[1]!,
        base.scenarios[2]!,
      ],
    };
    expect(figureNumbers(switched)).toEqual({
      g1: "1",
      g3: "2",
      g5: "3",
      g6: "4",
    });
  });

  it("移除圖片使該圖組失去圖號並讓後續前移", () => {
    const base = structure();
    const emptied: WorkStructure = {
      common_steps: [
        operation("step-1", [group("g1", { used: false }), group("g2", { used: false })]),
      ],
      scenarios: base.scenarios,
    };
    expect(figureNumbers(emptied)).toEqual({
      g3: "1",
      g4: "2",
      g6: "3",
    });
  });

  it("有效路徑節點依走訪順序而非節點陣列順序", () => {
    const entries = activeOperationIds(decisionScenario());
    expect(entries).toEqual(["entry-1", "op-a"]);

    const unanswered = { ...decisionScenario(), answers: {} };
    expect(activeOperationIds(unanswered)).toEqual(["entry-1"]);
  });
});
