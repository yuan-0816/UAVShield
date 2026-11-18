import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { normalizeWorkStructure, type CanvasScenario } from "./inspectionCanvasLayout";
import { computeScenarioPath } from "./inspectionActivePath";

function operation(nodeId: string): InspectionCanvasNode {
  return { node_id: nodeId, kind: "operation", text: "" };
}

function decision(nodeId: string, optionIds: string[]): InspectionCanvasNode {
  return {
    node_id: nodeId,
    kind: "decision",
    text: "",
    question: "要選哪個",
    options: optionIds.map((optionId) => ({ option_id: optionId, text: optionId })),
  };
}

function result(nodeId: string): InspectionCanvasNode {
  return { node_id: nodeId, kind: "result", text: "", result_type: "pass" };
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
): CanvasScenario {
  const structure = normalizeWorkStructure({
    common_steps: [],
    scenarios: [
      { scenario_id: "s1", name: "情境", excluded: false, nodes, connections, answers },
    ],
  });
  const first = structure.scenarios[0];
  if (first === undefined) {
    throw new Error("scenario missing");
  }
  return first;
}

describe("有效路徑狀態計算", () => {
  it("未回答的判斷讓入口到判斷為有效，後方分支為待選擇", () => {
    const path = computeScenarioPath(
      scenarioOf(
        [operation("entry"), decision("d1", ["opt-a", "opt-b"]), operation("after"), result("r1")],
        [
          link("c1", "entry", "d1"),
          link("c2", "d1", "after", "opt-a"),
          link("c3", "d1", "r1", "opt-b"),
        ],
      ),
    );

    expect(path.nodes["entry"]).toBe("active");
    expect(path.nodes["d1"]).toBe("active");
    expect(path.edges["c1"]).toBe("active");
    expect(path.edges["c2"]).toBe("pending");
    expect(path.edges["c3"]).toBe("pending");
    expect(path.nodes["after"]).toBe("pending");
    expect(path.nodes["r1"]).toBe("pending");
  });

  it("已回答時選中分支為有效，其他分支為未啟用且資料保留", () => {
    const path = computeScenarioPath(
      scenarioOf(
        [
          operation("entry"),
          decision("d1", ["opt-a", "opt-b"]),
          operation("kept"),
          operation("other"),
          result("r1"),
        ],
        [
          link("c1", "entry", "d1"),
          link("c2", "d1", "kept", "opt-a"),
          link("c3", "d1", "other", "opt-b"),
          link("c4", "kept", "r1"),
        ],
        { d1: "opt-a" },
      ),
    );

    expect(path.nodes["kept"]).toBe("active");
    expect(path.nodes["r1"]).toBe("active");
    expect(path.edges["c2"]).toBe("active");
    expect(path.nodes["other"]).toBe("inactive");
    expect(path.edges["c3"]).toBe("inactive");
  });

  it("切換答案後舊分支變未啟用而原資料節點仍在", () => {
    const path = computeScenarioPath(
      scenarioOf(
        [
          operation("entry"),
          decision("d1", ["opt-a", "opt-b"]),
          operation("first"),
          operation("second"),
        ],
        [
          link("c1", "entry", "d1"),
          link("c2", "d1", "first", "opt-a"),
          link("c3", "d1", "second", "opt-b"),
        ],
        { d1: "opt-b" },
      ),
    );

    expect(path.nodes["second"]).toBe("active");
    expect(path.nodes["first"]).toBe("inactive");
    expect(path.edges["c2"]).toBe("inactive");
    expect(path.edges["c3"]).toBe("active");
  });

  it("入口到不了的節點與連線為未啟用", () => {
    const path = computeScenarioPath(
      scenarioOf(
        [operation("entry"), operation("orphan"), operation("linked")],
        [link("c1", "orphan", "linked")],
      ),
    );

    expect(path.nodes["entry"]).toBe("active");
    expect(path.nodes["orphan"]).toBe("inactive");
    expect(path.nodes["linked"]).toBe("inactive");
    expect(path.edges["c1"]).toBe("inactive");
  });

  it("答案選項沒有後續連線時路徑停在該判斷", () => {
    const path = computeScenarioPath(
      scenarioOf(
        [operation("entry"), decision("d1", ["opt-a", "opt-b"]), operation("after")],
        [link("c1", "entry", "d1"), link("c2", "d1", "after", "opt-a")],
        { d1: "opt-b" },
      ),
    );

    expect(path.nodes["d1"]).toBe("active");
    expect(path.edges["c2"]).toBe("inactive");
    expect(path.nodes["after"]).toBe("inactive");
  });
});
