import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import {
  buildCanvasEdges,
  buildCanvasLayout,
  CANVAS_LAYOUT,
  normalizeWorkStructure,
} from "./inspectionCanvasLayout";

function step(nodeId: string): InspectionCanvasNode {
  return { node_id: nodeId, kind: "operation", text: "" };
}

function scenario(
  scenarioId: string,
  name = "",
  nodes: InspectionCanvasNode[] = [],
): InspectionScenario {
  return { scenario_id: scenarioId, name, nodes };
}

describe("檢測作業畫布外層連線", () => {
  it("完全沒有共用步驟時起始點直接連到所有情境", () => {
    const structure = normalizeWorkStructure({
      common_steps: [],
      scenarios: [scenario("s1"), scenario("s2")],
    });

    expect(buildCanvasEdges(structure).map((edge) => edge.id)).toEqual([
      "outer:system-start->s1",
      "outer:system-start->s2",
      "outer:s1->system-final",
      "outer:s2->system-final",
    ]);
  });

  it("有共用步驟時外層連線依序穿過共用步驟再分送情境", () => {
    const structure = normalizeWorkStructure({
      common_steps: [step("step-1"), step("step-2")],
      scenarios: [scenario("s1")],
    });

    expect(buildCanvasEdges(structure).map((edge) => edge.id)).toEqual([
      "outer:system-start->step-1",
      "outer:step-1->step-2",
      "outer:step-2->s1",
      "outer:s1->system-final",
    ]);
  });

  it("刪除全部共用步驟後恢復起始點直連情境", () => {
    const before = normalizeWorkStructure({
      common_steps: [step("step-1")],
      scenarios: [scenario("s1")],
    });
    expect(buildCanvasEdges(before).map((edge) => edge.id)).toEqual([
      "outer:system-start->step-1",
      "outer:step-1->s1",
      "outer:s1->system-final",
    ]);

    const after = normalizeWorkStructure({
      common_steps: [],
      scenarios: [scenario("s1")],
    });
    expect(buildCanvasEdges(after).map((edge) => edge.id)).toEqual([
      "outer:system-start->s1",
      "outer:s1->system-final",
    ]);
  });

  it("尚無情境時起始點直接連到最終作業結果", () => {
    const structure = normalizeWorkStructure({ common_steps: [], scenarios: [] });

    expect(buildCanvasEdges(structure).map((edge) => edge.id)).toEqual([
      "outer:system-start->system-final",
    ]);
  });
});

describe("檢測作業畫布版面", () => {
  it("情境框採相同寬度並上下排列", () => {
    const layout = buildCanvasLayout(
      normalizeWorkStructure({ common_steps: [], scenarios: [scenario("s1"), scenario("s2")] }),
    );

    expect(layout.scenarios["s1"]?.x).toBe(layout.scenarios["s2"]?.x);
    expect(layout.scenarios["s1"]?.y).toBe(0);
    expect(layout.scenarios["s2"]?.y).toBe(
      CANVAS_LAYOUT.scenario.height + CANVAS_LAYOUT.scenarioGap,
    );
  });

  it("入口操作節點放在所屬情境框內", () => {
    const layout = buildCanvasLayout(
      normalizeWorkStructure({
        common_steps: [],
        scenarios: [scenario("s1", "情境", [step("entry-1")])],
      }),
    );

    const frame = layout.scenarios["s1"];
    const entry = layout.operations["entry-1"];
    expect(frame).toBeDefined();
    expect(entry).toBeDefined();
    if (frame === undefined || entry === undefined) return;
    expect(entry.x).toBeGreaterThan(frame.x);
    expect(entry.x + CANVAS_LAYOUT.operation.width).toBeLessThanOrEqual(
      frame.x + CANVAS_LAYOUT.scenario.width,
    );
    expect(entry.y).toBeGreaterThanOrEqual(frame.y + CANVAS_LAYOUT.scenarioHeader);
    expect(entry.y + CANVAS_LAYOUT.operation.height).toBeLessThanOrEqual(
      frame.y + CANVAS_LAYOUT.scenario.height,
    );
  });

  it("共用步驟排在起始點與情境之間的同一列", () => {
    const layout = buildCanvasLayout(
      normalizeWorkStructure({
        common_steps: [step("step-1")],
        scenarios: [scenario("s1")],
      }),
    );

    const start = layout.start;
    const first = layout.steps["step-1"];
    const frame = layout.scenarios["s1"];
    expect(first).toBeDefined();
    expect(frame).toBeDefined();
    if (first === undefined || frame === undefined) return;
    expect(first.x).toBeGreaterThan(start.x + CANVAS_LAYOUT.start.width);
    expect(frame.x).toBeGreaterThan(first.x + CANVAS_LAYOUT.step.width);
    expect(Math.abs(first.y - start.y)).toBeLessThan(CANVAS_LAYOUT.step.height);
  });
});
