import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import {
  applyLayoutPositions,
  layoutWorkStructure,
  type AutoLayoutScope,
} from "./inspectionCanvasAutoLayout";
import {
  CANVAS_LAYOUT,
  SCENARIO_CONTENT_TOP,
  buildCanvasLayout,
  nodeSize,
  type CanvasScenario,
  type CanvasSize,
  type WorkStructure,
} from "./inspectionCanvasLayout";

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

type Box = Positioned;

/** Boxes that use the same measured sizes the layout was given. */
function measuredBoxes(
  structure: WorkStructure,
  positions: Record<string, { x: number; y: number }>,
  scenarioId: string,
  sizes: Record<string, CanvasSize>,
): Box[] {
  const scenario = structure.scenarios.find((entry) => entry.scenario_id === scenarioId);
  if (scenario === undefined) {
    return [];
  }
  return scenario.nodes.flatMap((node) => {
    const point = positions[node.node_id];
    if (point === undefined) {
      return [];
    }
    const size = sizes[node.node_id] ?? nodeSize(node.kind, node.options?.length ?? 0);
    return [{ id: node.node_id, x: point.x, y: point.y, width: size.width, height: size.height }];
  });
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Scenario with a decision whose first option target is much taller than its second. */
function tallBranchStructure(): WorkStructure {
  return structureOf(
    scenarioOf({
      scenario_id: "scenario-1",
      name: "高矮分支情境",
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

const TALL_SIZES: Record<string, CanvasSize> = {
  entry: { width: 200, height: 132 },
  ask: { width: 260, height: 300 },
  "yes-path": { width: 200, height: 360 },
  "no-path": { width: 200, height: 132 },
  done: { width: 200, height: 160 },
};

function byLayer(boxes: Box[]): Box[][] {
  const layers: Box[][] = [];
  for (const box of [...boxes].sort((a, b) => a.x - b.x)) {
    const layer = layers.find((entries) => Math.abs((entries[0] as Box).x - box.x) < 0.5);
    if (layer === undefined) {
      layers.push([box]);
    } else {
      layer.push(box);
    }
  }
  return layers;
}

describe("畫布自動排列同層頂端對齊（票 23）", () => {
  it("使用實際量測高度：每一層最上方節點都從同一內容起點開始", async () => {
    const structure = tallBranchStructure();
    const positions = await layoutWorkStructure(
      structure,
      { kind: "scenario", scenarioId: "scenario-1" },
      { nodeSizes: TALL_SIZES },
    );
    const boxes = measuredBoxes(structure, positions, "scenario-1", TALL_SIZES);
    const layers = byLayer(boxes);

    expect(layers).toHaveLength(4);
    for (const layer of layers) {
      const top = Math.min(...layer.map((box) => box.y));
      expect(top, `層 ${(layer[0] as Box).id} 的頂端`).toBe(SCENARIO_CONTENT_TOP);
    }
  });

  it("同層依量測高度加固定間距往下排列，判斷選項順序不變且不重疊", async () => {
    const structure = tallBranchStructure();
    const positions = await layoutWorkStructure(
      structure,
      { kind: "scenario", scenarioId: "scenario-1" },
      { nodeSizes: TALL_SIZES },
    );
    const boxes = measuredBoxes(structure, positions, "scenario-1", TALL_SIZES);
    const yesPath = at(boxes, "yes-path");
    const noPath = at(boxes, "no-path");

    // 判斷選項 opt-a 在 opt-b 之前，因此 opt-a 的目標節點仍在上方。
    expect(yesPath.y).toBeLessThan(noPath.y);
    // 間距以實際高度計算，不是固定估算高度。
    expect(noPath.y - (yesPath.y + yesPath.height)).toBe(CANVAS_LAYOUT.nodeGap);

    for (let index = 0; index < boxes.length; index += 1) {
      for (let other = index + 1; other < boxes.length; other += 1) {
        const left = boxes[index] as Box;
        const right = boxes[other] as Box;
        expect(overlaps(left, right), `${left.id} 與 ${right.id} 不得重疊`).toBe(false);
      }
    }

    // 流程仍由左至右，層與層之間維持固定水平間距。
    const layers = byLayer(boxes);
    for (let index = 1; index < layers.length; index += 1) {
      const previousRight = Math.max(
        ...(layers[index - 1] as Box[]).map((box) => box.x + box.width),
      );
      expect((layers[index]?.[0] as Box).x - previousRight).toBe(CANVAS_LAYOUT.columnGap);
    }
  });

  it("孤立節點以量測高度另列在主要流程下方且不重疊", async () => {
    const structure = structureOf(
      scenarioOf({
        scenario_id: "scenario-1",
        nodes: [operation("entry", "開始"), operation("linked", "已連接"), result("orphan")],
        connections: [link("c1", "entry", "linked")],
      }),
    );
    const sizes: Record<string, CanvasSize> = {
      entry: { width: 200, height: 132 },
      linked: { width: 200, height: 280 },
      orphan: { width: 200, height: 140 },
    };
    const positions = await layoutWorkStructure(
      structure,
      { kind: "scenario", scenarioId: "scenario-1" },
      { nodeSizes: sizes },
    );
    const boxes = measuredBoxes(structure, positions, "scenario-1", sizes);
    const orphan = at(boxes, "orphan");
    const flowBottom = Math.max(
      ...boxes.filter((box) => box.id !== "orphan").map((box) => box.y + box.height),
    );

    expect(orphan.y).toBeGreaterThanOrEqual(flowBottom + CANVAS_LAYOUT.nodeGap);
    for (const box of boxes) {
      if (box.id !== "orphan") {
        expect(overlaps(orphan, box), `孤立節點與 ${box.id} 不得重疊`).toBe(false);
      }
    }
  });

  it("尚未量測時以儲存寬度排列，寬節點不與後續層重疊（票 04）", async () => {
    const structure = structureOf(
      scenarioOf({
        scenario_id: "scenario-1",
        nodes: [{ ...operation("entry", "開始"), width: 460 }, result("done")],
        connections: [link("c1", "entry", "done")],
      }),
    );
    const positions = await layoutWorkStructure(structure, {
      kind: "scenario",
      scenarioId: "scenario-1",
    });

    const entry = positions["entry"];
    const done = positions["done"];
    expect(entry).toBeDefined();
    expect(done).toBeDefined();
    if (entry === undefined || done === undefined) return;
    expect(done.x).toBeGreaterThanOrEqual(entry.x + 460 + CANVAS_LAYOUT.columnGap);
  });
});

function resultWithType(
  id: string,
  resultType: InspectionCanvasNode["result_type"],
): InspectionCanvasNode {
  return { ...result(id), result_type: resultType };
}

function multiOptionDecision(id: string, optionIds: string[]): InspectionCanvasNode {
  return {
    node_id: id,
    kind: "decision",
    text: "",
    question: "要先檢查？",
    position: { x: 600, y: 400 },
    options: optionIds.map((optionId) => ({ option_id: optionId, text: optionId })),
  };
}

/**
 * Short branch reaches a result directly while the other option needs one more
 * operation: an arrangement that keeps each result behind its own path leaves
 * the direct result in an earlier column.
 */
function shortResultBranchStructure(): WorkStructure {
  return structureOf(
    scenarioOf({
      scenario_id: "scenario-1",
      name: "短分支結果情境",
      nodes: [
        operation("entry", "開始"),
        decision("ask"),
        resultWithType("early", "pass"),
        operation("branch", "需要再檢查"),
        resultWithType("late", "fail"),
      ],
      connections: [
        link("c1", "entry", "ask"),
        link("c2", "ask", "early", "opt-a"),
        link("c3", "ask", "branch", "opt-b"),
        link("c4", "branch", "late"),
      ],
      answers: { ask: "opt-a" },
    }),
  );
}

describe("畫布自動排列結果欄（票 03）", () => {
  it("可達結果節點集中在所有非結果節點之後的最終欄", async () => {
    const structure = shortResultBranchStructure();
    const positions = await layoutWorkStructure(structure, {
      kind: "scenario",
      scenarioId: "scenario-1",
    });
    const laid = positionsOf(structure, positions, "scenario-1");
    const early = at(laid, "early");
    const late = at(laid, "late");
    const nonResults = ["entry", "ask", "branch"].map((id) => at(laid, id));
    const nonResultRight = Math.max(...nonResults.map((box) => box.x + box.width));

    expect(early.x).toBe(late.x);
    expect(early.x).toBe(nonResultRight + CANVAS_LAYOUT.columnGap);
    for (const box of nonResults) {
      expect(early.x, `結果欄應在所有非結果節點 ${box.id} 之後`).toBeGreaterThan(box.x + box.width);
    }
  });

  it("同一個結果欄維持原本由上到下的順序，不依結果種類重排", async () => {
    const structure = structureOf(
      scenarioOf({
        scenario_id: "scenario-1",
        name: "三結果情境",
        nodes: [
          operation("entry", "開始"),
          multiOptionDecision("ask", ["opt-a", "opt-b", "opt-c"]),
          resultWithType("result-a", "fail"),
          resultWithType("result-b", "pass"),
          resultWithType("result-c", "not_applicable"),
          operation("long-path", "長路徑"),
          operation("long-path-end", "長路徑終點"),
        ],
        connections: [
          link("c1", "entry", "ask"),
          link("c2", "ask", "result-a", "opt-a"),
          link("c3", "ask", "result-b", "opt-b"),
          link("c4", "ask", "long-path", "opt-c"),
          link("c5", "long-path", "long-path-end"),
        ],
        answers: { ask: "opt-a" },
      }),
    );
    const positions = await layoutWorkStructure(structure, {
      kind: "scenario",
      scenarioId: "scenario-1",
    });
    const laid = positionsOf(structure, positions, "scenario-1");
    const resultA = at(laid, "result-a");
    const resultB = at(laid, "result-b");
    const longPathEnd = at(laid, "long-path-end");

    expect(resultA.x).toBe(resultB.x);
    expect(resultA.x).toBe(longPathEnd.x + longPathEnd.width + CANVAS_LAYOUT.columnGap);
    // 選項 opt-a 在 opt-b 之前，結果欄仍維持 result-a 在上、result-b 在下。
    expect(resultA.y).toBeLessThan(resultB.y);
  });

  it("從情境入口連不到的孤立結果仍留在情境下方那一列", async () => {
    const structure = structureOf(
      scenarioOf({
        scenario_id: "scenario-1",
        name: "孤立結果情境",
        nodes: [
          operation("entry", "開始"),
          resultWithType("done", "pass"),
          operation("deep-1", "深層一"),
          operation("deep-2", "深層二"),
          resultWithType("orphan", "fail"),
        ],
        connections: [
          link("c1", "entry", "done"),
          link("c2", "entry", "deep-1"),
          link("c3", "deep-1", "deep-2"),
        ],
      }),
    );
    const positions = await layoutWorkStructure(structure, {
      kind: "scenario",
      scenarioId: "scenario-1",
    });
    const laid = positionsOf(structure, positions, "scenario-1");
    const done = at(laid, "done");
    const deep2 = at(laid, "deep-2");
    const orphan = at(laid, "orphan");
    const flowBottom = Math.max(
      ...laid.filter((box) => box.id !== "orphan").map((box) => box.y + box.height),
    );

    expect(done.x).toBe(deep2.x + deep2.width + CANVAS_LAYOUT.columnGap);
    expect(orphan.x).toBe(CANVAS_LAYOUT.scenarioPadding);
    expect(orphan.y).toBeGreaterThanOrEqual(flowBottom + CANVAS_LAYOUT.nodeGap);
  });

  it("結果欄只改變位置，流程、連線、答案、步驟文字與圖組都不變", async () => {
    const structure = shortResultBranchStructure();
    const scenario = structure.scenarios[0] as CanvasScenario;
    scenario.nodes = scenario.nodes.map((node) =>
      node.node_id === "branch"
        ? {
            ...node,
            figure_groups: [{ group_id: "g1", layout: "double", caption: "外觀照片", usages: [] }],
          }
        : node,
    );
    const before = JSON.parse(JSON.stringify(structure)) as WorkStructure;
    const positions = await layoutWorkStructure(structure, {
      kind: "scenario",
      scenarioId: "scenario-1",
    });
    const applied = applyLayoutPositions(structure, positions);

    expect(stripPositions(applied)).toEqual(stripPositions(before));
    expect(applied.scenarios[0]?.connections).toEqual(before.scenarios[0]?.connections);
    expect(applied.scenarios[0]?.answers).toEqual(before.scenarios[0]?.answers);
    expect(structure).toEqual(before);
    // 排列確實把直接接結果的短分支拉進最終欄。
    expect(positions["early"]?.x).toBeGreaterThan(positions["branch"]?.x ?? 0);
  });

  it("每個情境的結果欄都留在自己的情境框內，不同情境不合併", async () => {
    const structure = structureOf(
      {
        ...(shortResultBranchStructure().scenarios[0] as CanvasScenario),
        scenario_id: "scenario-1",
        name: "第一情境",
      },
      scenarioOf({
        scenario_id: "scenario-2",
        name: "第二情境",
        nodes: [operation("entry-2", "開始"), resultWithType("only-result", "pass")],
        connections: [link("b1", "entry-2", "only-result")],
      }),
    );
    const positions = await layoutWorkStructure(structure, { kind: "all" });
    const applied = applyLayoutPositions(structure, positions);
    const layout = buildCanvasLayout(applied);

    const frame = (scenarioId: string) => {
      const origin = layout.scenarios[scenarioId];
      const size = layout.scenarioSizes[scenarioId];
      if (origin === undefined || size === undefined) {
        throw new Error(`frame for ${scenarioId} missing`);
      }
      return { origin, size };
    };
    const inside = (scenarioId: string, nodeId: string): boolean => {
      const node = applied.scenarios
        .find((entry) => entry.scenario_id === scenarioId)
        ?.nodes.find((entry) => entry.node_id === nodeId);
      const point = layout.operations[nodeId];
      if (node === undefined || point === undefined) {
        throw new Error(`node ${nodeId} missing`);
      }
      const size = nodeSize(node.kind, node.options?.length ?? 0);
      const { origin, size: frameSize } = frame(scenarioId);
      return (
        point.x >= origin.x &&
        point.y >= origin.y &&
        point.x + size.width <= origin.x + frameSize.width &&
        point.y + size.height <= origin.y + frameSize.height
      );
    };

    const frameOne = frame("scenario-1");
    const frameTwo = frame("scenario-2");
    // 不同情境的框上下分開，結果各自留在自己的框內，不會被合併到同一欄。
    expect(frameOne.origin.y + frameOne.size.height).toBeLessThan(frameTwo.origin.y);
    for (const nodeId of ["early", "late"]) {
      expect(inside("scenario-1", nodeId), `${nodeId} 應在第一情境框內`).toBe(true);
    }
    expect(inside("scenario-2", "only-result")).toBe(true);

    const early = layout.operations["early"];
    const late = layout.operations["late"];
    const only = layout.operations["only-result"];
    expect(early?.x).toBe(late?.x);
    expect(only?.y).toBeGreaterThanOrEqual(frameTwo.origin.y);
    expect(only?.x).toBeGreaterThanOrEqual(frameTwo.origin.x);
  });
});
