import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode } from "../api/inspectionWork";
import type { CanvasScenario, WorkStructure } from "./inspectionCanvasLayout";
import { serializeFieldSegments } from "./inspectionFieldTokens";
import {
  activeOperationIds,
  collectUnresolvedFigureIds,
  figureNumbers,
} from "./inspectionFigureNumbers";

function group(
  groupId: string,
  options: { used?: boolean; caption?: string } = {},
): NonNullable<InspectionCanvasNode["figure_groups"]>[number] {
  const used = options.used ?? true;
  return {
    group_id: groupId,
    layout: "single",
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

function decisionNode(): InspectionCanvasNode {
  return {
    node_id: "decision-1",
    kind: "decision",
    text: "",
    question: "走哪條路",
    options: [
      { option_id: "opt-a", text: "A" },
      { option_id: "opt-b", text: "B" },
    ],
  };
}

function resultNode(nodeId: string, resultType: "pass" | "fail"): InspectionCanvasNode {
  return { node_id: nodeId, kind: "result", text: "", result_type: resultType };
}

function link(
  connectionId: string,
  source: string,
  target: string,
  sourceOptionId?: string,
): CanvasScenario["connections"][number] {
  return {
    connection_id: connectionId,
    source_node_id: source,
    target_node_id: target,
    source_handle: "right",
    target_handle: "left",
    ...(sourceOptionId === undefined ? {} : { source_option_id: sourceOptionId }),
  };
}

function decisionScenario(): CanvasScenario {
  return scenario({
    scenario_id: "scenario-1",
    name: "第一情境",
    nodes: [
      operation("entry-1", [group("g3")]),
      decisionNode(),
      operation("op-a", [group("g4")]),
      operation("op-b", [group("g5")]),
      resultNode("result-a", "pass"),
      resultNode("result-b", "fail"),
    ],
    connections: [
      link("link-1", "entry-1", "decision-1"),
      link("link-2", "decision-1", "op-a", "opt-a"),
      link("link-3", "decision-1", "op-b", "opt-b"),
      link("link-4", "op-a", "result-a"),
      link("link-5", "op-b", "result-b"),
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
        nodes: [operation("entry-2", [group("g6")]), resultNode("result-2", "pass")],
        connections: [link("link-6", "entry-2", "result-2")],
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
    expect(figureNumbers(structure(), "6.2.1")).toEqual({
      g1: "6.2.1-1",
      g3: "6.2.1-2",
      g4: "6.2.1-3",
      g6: "6.2.1-4",
    });
  });

  it("圖號格式為測項編號-序號，與後端使用相同的順序與起算方式", () => {
    // The backend test test_figure_numbers_follow_shared_steps_scenario_order_and_effective_path
    // asserts the same values for this fixture, so both projections stay in step.
    const numbers = figureNumbers(structure(), "6.1.1");
    expect(Object.values(numbers)).toEqual(["6.1.1-1", "6.1.1-2", "6.1.1-3", "6.1.1-4"]);
    expect(numbers["g1"]).toBe("6.1.1-1");
  });

  it("情境重排後圖號立即更新", () => {
    const base = structure();
    const reordered: WorkStructure = {
      common_steps: base.common_steps,
      scenarios: [base.scenarios[1]!, base.scenarios[0]!, base.scenarios[2]!],
    };
    expect(figureNumbers(reordered, "6.2.1")).toEqual({
      g1: "6.2.1-1",
      g6: "6.2.1-2",
      g3: "6.2.1-3",
      g4: "6.2.1-4",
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
    expect(figureNumbers(switched, "6.2.1")).toEqual({
      g1: "6.2.1-1",
      g3: "6.2.1-2",
      g5: "6.2.1-3",
      g6: "6.2.1-4",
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
    expect(figureNumbers(emptied, "6.2.1")).toEqual({
      g3: "6.2.1-1",
      g4: "6.2.1-2",
      g6: "6.2.1-3",
    });
  });

  it("有效路徑節點依走訪順序而非節點陣列順序", () => {
    const entries = activeOperationIds(decisionScenario());
    expect(entries).toEqual(["entry-1", "op-a"]);

    const unanswered = { ...decisionScenario(), answers: {} };
    expect(activeOperationIds(unanswered)).toEqual(["entry-1"]);
  });
});

function figureToken(groupId: string): string {
  return serializeFieldSegments([{ type: "figure", groupId }]);
}

describe("未解決圖號引用", () => {
  it("報告範圍內的引用只有指向會取得圖號的圖組才算已解決", () => {
    const base = structure();
    // 共用步驟文字同時指向未啟用分支的 g5 與已移出情境的 g7：兩者都沒有圖號。
    const referenced: WorkStructure = {
      common_steps: [
        operation(
          "step-1",
          [group("g1"), group("g2", { used: false })],
          `參照 ${figureToken("g5")} 與 ${figureToken("g7")}`,
        ),
      ],
      scenarios: base.scenarios,
    };
    expect(collectUnresolvedFigureIds(referenced)).toEqual(new Set(["g5", "g7"]));
  });

  it("有效路徑上的非空圖組已解決，空圖組與不存在的圖組仍未解決", () => {
    const base = structure();
    const mixed: WorkStructure = {
      common_steps: [
        operation(
          "step-1",
          [group("g1"), group("g2", { used: false })],
          `A ${figureToken("g6")} B ${figureToken("g2")} C ${figureToken("missing")}`,
        ),
      ],
      scenarios: base.scenarios,
    };
    expect(collectUnresolvedFigureIds(mixed)).toEqual(new Set(["g2", "missing"]));
  });

  it("報告範圍外的文字只檢查圖組是否存在，不因尚未編號標示未解決", () => {
    const base = structure();
    // 已移出情境與未啟用分支自己的文字仍可指向自己的圖組：範圍外維持既有顯示。
    const outside: WorkStructure = {
      common_steps: base.common_steps,
      scenarios: [
        {
          ...base.scenarios[0]!,
          nodes: base.scenarios[0]!.nodes.map((node) =>
            node.node_id === "op-b" ? { ...node, text: `參照 ${figureToken("g4")}` } : node,
          ),
        },
        base.scenarios[1]!,
        {
          ...base.scenarios[2]!,
          nodes: base.scenarios[2]!.nodes.map((node) =>
            node.node_id === "entry-3" ? { ...node, text: `參照 ${figureToken("g7")}` } : node,
          ),
        },
      ],
    };
    expect(collectUnresolvedFigureIds(outside)).toEqual(new Set());
  });
});
