import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { normalizeWorkStructure, type WorkStructure } from "./inspectionCanvasLayout";
import { canConnect } from "./inspectionConnections";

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
