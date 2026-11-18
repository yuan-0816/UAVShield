import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import {
  applyLayoutPositions,
  layoutWorkStructure,
  type AutoLayoutScope,
} from "./inspectionCanvasAutoLayout";
import { nodeSize, type CanvasScenario, type WorkStructure } from "./inspectionCanvasLayout";

function operation(id: string, text: string): InspectionCanvasNode {
  return { node_id: id, kind: "operation", text, position: { x: 600, y: 400 } };
}

function decision(id: string): InspectionCanvasNode {
  return {
    node_id: id,
    kind: "decision",
    text: "",
    question: "要先檢查？",
    position: { x: 600, y: 400 },
    options: [
      { option_id: "opt-a", text: "是" },
      { option_id: "opt-b", text: "否" },
    ],
  };
}

function result(id: string): InspectionCanvasNode {
  return {
    node_id: id,
    kind: "result",
    text: "完成",
    result_type: "pass",
    position: { x: 600, y: 400 },
  };
}

function link(
  id: string,
  source: string,
  target: string,
  sourceOptionId: string | null = null,
): NonNullable<InspectionScenario["connections"]>[number] {
  return {
    connection_id: id,
    source_node_id: source,
    target_node_id: target,
    source_option_id: sourceOptionId,
    source_handle: "right",
    target_handle: "left",
  };
}

function scenarioOf(partial: Partial<CanvasScenario> & { scenario_id: string }): CanvasScenario {
  return {
    name: "情境",
    fields: {},
    field_values: {},
    excluded: false,
    nodes: [],
    connections: [],
    answers: {},
    ...partial,
  };
}

function structureOf(...scenarios: CanvasScenario[]): WorkStructure {
  return { common_steps: [], scenarios };
}

/** Scenario A: entry -> decision; option A -> operation -> result, option B -> operation. */
function branchingStructure(): WorkStructure {
  return structureOf(
    scenarioOf({
      scenario_id: "scenario-1",
      name: "分支情境",
      nodes: [
        operation("entry", "開始"),
        decision("ask"),
        operation("yes-path", "是路徑"),
        operation("no-path", "否路徑"),
        result("done"),
      ],
      connections: [
        link("c1", "entry", "ask"),
        link("c2", "ask", "yes-path", "opt-a"),
        link("c3", "ask", "no-path", "opt-b"),
        link("c4", "yes-path", "done"),
      ],
      answers: { ask: "opt-a" },
    }),
  );
}

type Positioned = { id: string; x: number; y: number; width: number; height: number };

function positionsOf(
  structure: WorkStructure,
  positions: Record<string, { x: number; y: number }>,
  scenarioId: string,
): Positioned[] {
  const scenario = structure.scenarios.find((entry) => entry.scenario_id === scenarioId);
  if (scenario === undefined) {
    return [];
  }
  return scenario.nodes.flatMap((node) => {
    const point = positions[node.node_id];
    if (point === undefined) {
      return [];
    }
    const size = nodeSize(node.kind, node.options?.length ?? 0);
    return [{ id: node.node_id, x: point.x, y: point.y, width: size.width, height: size.height }];
  });
}

function at(positions: Positioned[], id: string): Positioned {
  const found = positions.find((entry) => entry.id === id);
  if (found === undefined) {
    throw new Error(`position for ${id} missing`);
  }
  return found;
}

/** Structure without any node position, for "only positions changed" checks. */
function stripPositions(structure: WorkStructure): WorkStructure {
  return {
    common_steps: structure.common_steps.map((step) => ({ ...step, position: null })),
    scenarios: structure.scenarios.map((scenario) => ({
      ...scenario,
      nodes: scenario.nodes.map((node) => ({ ...node, position: null })),
    })),
  };
}

describe("畫布自動排列 adapter", () => {
  it("排列目前情境把入口到結果由左至右分層，判斷選項保持由上到下", async () => {
    const structure = branchingStructure();
    const scope: AutoLayoutScope = { kind: "scenario", scenarioId: "scenario-1" };
    const positions = await layoutWorkStructure(structure, scope);
    const laid = positionsOf(structure, positions, "scenario-1");

    const entry = at(laid, "entry");
    const ask = at(laid, "ask");
    const yesPath = at(laid, "yes-path");
    const noPath = at(laid, "no-path");
    const done = at(laid, "done");

    expect(entry.x).toBeLessThan(ask.x);
    expect(ask.x).toBeLessThan(yesPath.x);
    expect(yesPath.x).toBeLessThan(done.x);
    // 判斷選項 opt-a 在 opt-b 之前，所以其目標節點必須在上方。
    expect(yesPath.y).toBeLessThan(noPath.y);
  });

  it("排列只回傳位置且套用後不改變流程、內容與答案", async () => {
    const structure = branchingStructure();
    const before = JSON.parse(JSON.stringify(structure)) as WorkStructure;
    const positions = await layoutWorkStructure(structure, {
      kind: "scenario",
      scenarioId: "scenario-1",
    });
    const applied = applyLayoutPositions(structure, positions);

    expect(stripPositions(applied)).toEqual(stripPositions(before));
    expect(structure).toEqual(before);
    for (const scenario of applied.scenarios) {
      for (const node of scenario.nodes) {
        expect(node.position).not.toBeNull();
      }
    }
  });

  it("未連到入口的孤立節點保留並排在情境下方", async () => {
    const structure = structureOf(
      scenarioOf({
        scenario_id: "scenario-1",
        nodes: [operation("entry", "開始"), operation("linked", "已連接"), result("orphan")],
        connections: [link("c1", "entry", "linked")],
      }),
    );
    const positions = await layoutWorkStructure(structure, {
      kind: "scenario",
      scenarioId: "scenario-1",
    });
    const laid = positionsOf(structure, positions, "scenario-1");
    const orphan = at(laid, "orphan");
    const rooted = [at(laid, "entry"), at(laid, "linked")];

    expect(positions["orphan"]).toBeDefined();
    for (const node of rooted) {
      expect(orphan.y).toBeGreaterThan(node.y);
      expect(orphan.y).toBeGreaterThan(node.y + node.height);
    }
    // 孤立節點仍在入口右側的內容範圍內（保留在情境內，不被移除）。
    expect(orphan.x).toBeGreaterThanOrEqual(at(laid, "entry").x);
  });

  it("排列全部涵蓋所有參與情境，排除情境不排不改", async () => {
    const structure = structureOf(
      scenarioOf({ scenario_id: "scenario-1", nodes: [operation("a1", "甲")] }),
      scenarioOf({ scenario_id: "scenario-2", nodes: [operation("b1", "乙")] }),
      scenarioOf({ scenario_id: "scenario-3", excluded: true, nodes: [operation("c1", "丙")] }),
    );
    const all = await layoutWorkStructure(structure, { kind: "all" });
    expect(Object.keys(all).sort()).toEqual(["a1", "b1"]);

    const one = await layoutWorkStructure(structure, {
      kind: "scenario",
      scenarioId: "scenario-2",
    });
    expect(Object.keys(one)).toEqual(["b1"]);
  });

  it("沒有可排節點時回傳空位置且套用維持原樣", async () => {
    const structure = structureOf(scenarioOf({ scenario_id: "scenario-1", nodes: [] }));
    const positions = await layoutWorkStructure(structure, { kind: "all" });
    expect(positions).toEqual({});
    expect(applyLayoutPositions(structure, positions)).toBe(structure);
  });
});
