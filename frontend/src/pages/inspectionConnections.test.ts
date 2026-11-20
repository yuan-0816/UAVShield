import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { normalizeWorkStructure, type WorkStructure } from "./inspectionCanvasLayout";
import { canConnect, normalizeCandidate } from "./inspectionConnections";

function operation(nodeId: string): InspectionCanvasNode {
  return { node_id: nodeId, kind: "operation", text: "" };
}

function result(nodeId: string, type: "pass" | "fail" | "not_applicable"): InspectionCanvasNode {
  return { node_id: nodeId, kind: "result", text: "", result_type: type };
}

function scenario(
  scenarioId: string,
  nodes: InspectionCanvasNode[],
  connections: InspectionScenario["connections"] = [],
): InspectionScenario {
  return { scenario_id: scenarioId, name: scenarioId, excluded: false, nodes, connections };
}

function connection(
  connectionId: string,
  source: string,
  target: string,
): NonNullable<InspectionScenario["connections"]>[number] {
  return {
    connection_id: connectionId,
    source_node_id: source,
    target_node_id: target,
    source_handle: "right",
    target_handle: "left",
  };
}

function structure(...scenarios: InspectionScenario[]): WorkStructure {
  return normalizeWorkStructure({ common_steps: [], scenarios });
}

describe("情境內連線合法性", () => {
  it("允許來源沒有後續且目標沒有重複匯入的連線", () => {
    const state = structure(scenario("s1", [operation("entry"), operation("op1")]));

    expect(canConnect(state, { source: "entry", target: "op1" })).toBe(true);
  });

  it("拒絕來源已有後續的連線", () => {
    const state = structure(
      scenario(
        "s1",
        [operation("entry"), operation("op1"), operation("op2")],
        [connection("conn-1", "entry", "op1")],
      ),
    );

    expect(canConnect(state, { source: "entry", target: "op2" })).toBe(false);
  });

  it("拒絕匯入一般操作節點的第二條連線但允許共享結果", () => {
    const state = structure(
      scenario(
        "s1",
        [operation("entry"), operation("op1"), operation("op2"), result("r1", "fail")],
        [connection("conn-1", "entry", "op1"), connection("conn-2", "op1", "r1")],
      ),
    );

    expect(canConnect(state, { source: "op2", target: "op1" })).toBe(false);
    expect(canConnect(state, { source: "op2", target: "r1" })).toBe(true);
  });

  it("拒絕結果節點作為來源", () => {
    const state = structure(scenario("s1", [operation("entry"), result("r1", "pass")]));

    expect(canConnect(state, { source: "r1", target: "entry" })).toBe(false);
  });

  it("拒絕跨情境與共用步驟節點的連線", () => {
    const state = normalizeWorkStructure({
      common_steps: [{ node_id: "step-1", kind: "operation", text: "" }],
      scenarios: [scenario("s1", [operation("entry")]), scenario("s2", [operation("other")])],
    });

    expect(canConnect(state, { source: "entry", target: "other" })).toBe(false);
    expect(canConnect(state, { source: "step-1", target: "entry" })).toBe(false);
    expect(canConnect(state, { source: "entry", target: "ghost" })).toBe(false);
  });

  it("拒絕手動建立共用步驟與情境間的外層線（外層線只由系統產生）", () => {
    const state = normalizeWorkStructure({
      common_steps: [{ node_id: "step-1", kind: "operation", text: "" }],
      scenarios: [scenario("s1", [operation("entry")]), scenario("s2", [operation("other")])],
    });

    // 共用步驟 → 情境第一節點
    expect(canConnect(state, { source: "step-1", target: "entry" })).toBe(false);
    // 共用步驟 → 情境框識別碼（外層線實際的目標不是情境內節點）
    expect(canConnect(state, { source: "step-1", target: "s1" })).toBe(false);
    // 情境內節點 → 情境框識別碼
    expect(canConnect(state, { source: "entry", target: "s1" })).toBe(false);
    // 情境框 → 最終作業結果（同為系統管理的外層線）
    expect(canConnect(state, { source: "s1", target: "system-final" })).toBe(false);
  });

  it("拒絕自我連線與會形成循環的連線", () => {
    const cycle = structure(
      scenario(
        "s1",
        [operation("entry"), operation("op1"), operation("op2")],
        [connection("conn-1", "entry", "op1"), connection("conn-2", "op1", "op2")],
      ),
    );

    expect(canConnect(cycle, { source: "entry", target: "entry" })).toBe(false);
    expect(canConnect(cycle, { source: "op2", target: "entry" })).toBe(false);
  });

  it("改接時忽略被移動的原連線", () => {
    const state = structure(
      scenario(
        "s1",
        [operation("entry"), operation("op1"), operation("op2")],
        [connection("conn-1", "entry", "op1")],
      ),
    );

    expect(canConnect(state, { source: "entry", target: "op2" })).toBe(false);
    expect(
      canConnect(state, { source: "entry", target: "op2" }, { ignoreConnectionId: "conn-1" }),
    ).toBe(true);
  });

  it("只接受四個方向的連接埠", () => {
    const state = structure(scenario("s1", [operation("entry"), operation("op1")]));

    expect(canConnect(state, { source: "entry", target: "op1", sourceHandle: "middle" })).toBe(
      false,
    );
    expect(canConnect(state, { source: "entry", target: "op1", targetHandle: null })).toBe(true);
  });
});

function decisionNode(nodeId: string, optionIds: string[]): InspectionCanvasNode {
  return {
    node_id: nodeId,
    kind: "decision",
    text: "",
    question: "問題",
    options: optionIds.map((optionId) => ({ option_id: optionId, text: optionId })),
  };
}

describe("判斷節點選項連線", () => {
  it("判斷節點只能從專屬選項連接埠拉出分支", () => {
    const state = structure(
      scenario("s1", [
        operation("entry"),
        decisionNode("d1", ["opt-a", "opt-b"]),
        operation("op1"),
      ]),
    );

    expect(canConnect(state, { source: "d1", target: "op1", sourceHandle: "option:opt-a" })).toBe(
      true,
    );
    expect(canConnect(state, { source: "d1", target: "op1", sourceHandle: "right" })).toBe(false);
    expect(canConnect(state, { source: "d1", target: "op1", sourceHandle: "option:ghost" })).toBe(
      false,
    );
  });

  it("同一選項只有一條後續，不同選項各自可連", () => {
    const state = structure(
      scenario(
        "s1",
        [
          operation("entry"),
          decisionNode("d1", ["opt-a", "opt-b"]),
          operation("op1"),
          operation("op2"),
        ],
        [connection("conn-1", "d1", "op1")],
      ),
    );
    const withOption = {
      ...state,
      scenarios: state.scenarios.map((entry) => ({
        ...entry,
        connections: entry.connections.map((link) => ({ ...link, source_option_id: "opt-a" })),
      })),
    };

    expect(
      canConnect(withOption, { source: "d1", target: "op2", sourceHandle: "option:opt-a" }),
    ).toBe(false);
    expect(
      canConnect(withOption, { source: "d1", target: "op2", sourceHandle: "option:opt-b" }),
    ).toBe(true);
  });

  it("拒絕匯入判斷節點的第二條連線", () => {
    const state = structure(
      scenario(
        "s1",
        [operation("entry"), operation("op1"), decisionNode("d1", ["opt-a"])],
        [connection("conn-1", "entry", "d1")],
      ),
    );

    expect(canConnect(state, { source: "op1", target: "d1" })).toBe(false);
  });

  it("操作節點不能使用選項連接埠", () => {
    const state = structure(scenario("s1", [operation("entry"), operation("op1")]));

    expect(
      canConnect(state, { source: "entry", target: "op1", sourceHandle: "option:opt-a" }),
    ).toBe(false);
  });

  it("候選連線解析選項連接埠為選項識別碼", () => {
    const normalized = normalizeCandidate({
      source: "d1",
      target: "op1",
      sourceHandle: "option:opt-a",
      targetHandle: null,
    });
    expect(normalized).toEqual({
      source: "d1",
      target: "op1",
      sourceHandle: "right",
      targetHandle: "left",
      sourceOptionId: "opt-a",
    });

    const plain = normalizeCandidate({ source: "entry", target: "op1" });
    expect(plain.sourceOptionId).toBeNull();
    expect(plain.sourceHandle).toBe("right");
  });
});
