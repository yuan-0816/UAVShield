import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import {
  buildCanvasEdges,
  buildCanvasLayout,
  buildInnerEdges,
  CANVAS_LAYOUT,
  growFrameSize,
  normalizeWorkStructure,
  retainFrameSizes,
  type CanvasScenario,
} from "./inspectionCanvasLayout";

function step(nodeId: string): InspectionCanvasNode {
  return { node_id: nodeId, kind: "operation", text: "" };
}

function scenario(
  scenarioId: string,
  name = "",
  nodes: InspectionCanvasNode[] = [],
  connections: NonNullable<InspectionScenario["connections"]> = [],
): CanvasScenario {
  return {
    scenario_id: scenarioId,
    name,
    fields: {},
    field_values: {},
    excluded: false,
    nodes,
    connections,
    answers: {},
  };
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

  it("情境重排、新增與刪除時外層線依目前情境順序重算", () => {
    const before = normalizeWorkStructure({
      common_steps: [step("step-1")],
      scenarios: [scenario("s1"), scenario("s2")],
    });
    expect(buildCanvasEdges(before).map((edge) => edge.id)).toEqual([
      "outer:system-start->step-1",
      "outer:step-1->s1",
      "outer:step-1->s2",
      "outer:s1->system-final",
      "outer:s2->system-final",
    ]);

    const reordered = normalizeWorkStructure({
      common_steps: [step("step-1")],
      scenarios: [scenario("s2"), scenario("s1")],
    });
    expect(buildCanvasEdges(reordered).map((edge) => edge.id)).toEqual([
      "outer:system-start->step-1",
      "outer:step-1->s2",
      "outer:step-1->s1",
      "outer:s2->system-final",
      "outer:s1->system-final",
    ]);

    const added = normalizeWorkStructure({
      common_steps: [step("step-1")],
      scenarios: [scenario("s2"), scenario("s3"), scenario("s1")],
    });
    expect(buildCanvasEdges(added).map((edge) => edge.id)).toEqual([
      "outer:system-start->step-1",
      "outer:step-1->s2",
      "outer:step-1->s3",
      "outer:step-1->s1",
      "outer:s2->system-final",
      "outer:s3->system-final",
      "outer:s1->system-final",
    ]);

    const removed = normalizeWorkStructure({
      common_steps: [step("step-1")],
      scenarios: [scenario("s2")],
    });
    expect(buildCanvasEdges(removed).map((edge) => edge.id)).toEqual([
      "outer:system-start->step-1",
      "outer:step-1->s2",
      "outer:s2->system-final",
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

describe("檢測作業畫布情境內版面", () => {
  const nodes: InspectionCanvasNode[] = [
    { node_id: "entry-1", kind: "operation", text: "" },
    { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
  ];

  it("沒有儲存位置時依節點順序由左至右排入情境框", () => {
    const layout = buildCanvasLayout(
      normalizeWorkStructure({ common_steps: [], scenarios: [scenario("s1", "", nodes)] }),
    );

    const frame = layout.scenarios["s1"];
    const entry = layout.operations["entry-1"];
    const result = layout.operations["result-1"];
    expect(frame).toBeDefined();
    expect(entry).toBeDefined();
    expect(result).toBeDefined();
    if (frame === undefined || entry === undefined || result === undefined) return;
    expect(entry.y).toBe(result.y);
    expect(result.x).toBeGreaterThan(entry.x);
    expect(result.x - entry.x).toBe(CANVAS_LAYOUT.operation.width + CANVAS_LAYOUT.nodeGap);
    const size = layout.scenarioSizes["s1"];
    expect(size).toBeDefined();
    if (size === undefined) return;
    expect(result.x + CANVAS_LAYOUT.result.width).toBeLessThanOrEqual(frame.x + size.width);
    expect(result.y + CANVAS_LAYOUT.result.height).toBeLessThanOrEqual(frame.y + size.height);
  });

  it("已儲存位置優先於預設順序位置", () => {
    const moved: InspectionCanvasNode[] = [
      { node_id: "entry-1", kind: "operation", text: "", position: { x: 300, y: 120 } },
    ];
    const layout = buildCanvasLayout(
      normalizeWorkStructure({ common_steps: [], scenarios: [scenario("s1", "", moved)] }),
    );

    const frame = layout.scenarios["s1"];
    const entry = layout.operations["entry-1"];
    expect(frame).toBeDefined();
    expect(entry).toBeDefined();
    if (frame === undefined || entry === undefined) return;
    expect(entry.x).toBe(frame.x + 300);
    expect(entry.y).toBe(frame.y + 120);
  });

  it("節點接近邊界時情境框向右與向下擴張且全部情境同寬", () => {
    const far: InspectionCanvasNode[] = [
      { node_id: "entry-1", kind: "operation", text: "", position: { x: 700, y: 40 } },
    ];
    const layout = buildCanvasLayout(
      normalizeWorkStructure({
        common_steps: [],
        scenarios: [scenario("s1", "", far), scenario("s2")],
      }),
    );

    const first = layout.scenarioSizes["s1"];
    const second = layout.scenarioSizes["s2"];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) return;
    expect(first.width).toBeGreaterThan(700 + CANVAS_LAYOUT.operation.width);
    expect(first.width).toBe(second.width);

    const firstFrame = layout.scenarios["s1"];
    const secondFrame = layout.scenarios["s2"];
    expect(firstFrame).toBeDefined();
    expect(secondFrame).toBeDefined();
    if (firstFrame === undefined || secondFrame === undefined) return;
    expect(secondFrame.y).toBe(firstFrame.y + first.height + CANVAS_LAYOUT.scenarioGap);
  });

  it("情境內連線輸出來源與目標方向", () => {
    const edges = buildInnerEdges(
      scenario(
        "s1",
        "",
        [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
        ],
        [
          {
            connection_id: "conn-1",
            source_node_id: "entry-1",
            target_node_id: "result-1",
            source_handle: "bottom",
            target_handle: "top",
          },
        ],
      ),
    );

    expect(edges).toEqual([
      {
        id: "conn-1",
        source: "entry-1",
        target: "result-1",
        sourceHandle: "bottom",
        targetHandle: "top",
      },
    ]);
  });
});

describe("檢測作業畫布實際量測與拖曳位置", () => {
  const singleEntry = normalizeWorkStructure({
    common_steps: [],
    scenarios: [scenario("s1", "", [{ node_id: "entry-1", kind: "operation", text: "" }])],
  });

  it("情境框依節點實際量測擴張而非估算常數", () => {
    const layout = buildCanvasLayout(singleEntry, {
      nodeSizes: { "entry-1": { width: 700, height: 420 } },
    });

    const size = layout.scenarioSizes["s1"];
    expect(size).toBeDefined();
    // 預設位置 y = 標題列 48 + 內距 16 = 64；框底需再留一份內距。
    const minY = CANVAS_LAYOUT.scenarioHeader + CANVAS_LAYOUT.scenarioPadding;
    expect(size!.height).toBeGreaterThanOrEqual(minY + 420 + CANVAS_LAYOUT.scenarioPadding);
    expect(size!.width).toBeGreaterThanOrEqual(
      CANVAS_LAYOUT.scenarioPadding + 700 + CANVAS_LAYOUT.scenarioPadding,
    );
  });

  it("拖曳中的節點位置納入情境框尺寸", () => {
    const base = buildCanvasLayout(singleEntry);
    const origin = base.scenarios["s1"];
    expect(origin).toBeDefined();

    const layout = buildCanvasLayout(singleEntry, {
      dragPositions: { "entry-1": { x: origin!.x + 700, y: origin!.y + 400 } },
    });

    const size = layout.scenarioSizes["s1"];
    expect(size).toBeDefined();
    expect(size!.width).toBeGreaterThanOrEqual(
      700 + CANVAS_LAYOUT.operation.width + CANVAS_LAYOUT.scenarioPadding,
    );
    expect(size!.height).toBeGreaterThanOrEqual(
      400 + CANVAS_LAYOUT.operation.height + CANVAS_LAYOUT.scenarioPadding,
    );
  });

  it("拖曳整個情境框時內部相對位置不變，框尺寸不跟著位移放大", () => {
    const base = buildCanvasLayout(singleEntry);
    const origin = base.scenarios["s1"];
    expect(origin).toBeDefined();
    const saved = { x: CANVAS_LAYOUT.scenarioPadding, y: 64 };
    const delta = { x: 40, y: 60 };

    const layout = buildCanvasLayout(singleEntry, {
      dragPositions: {
        s1: { x: origin!.x + delta.x, y: origin!.y + delta.y },
        "entry-1": { x: origin!.x + saved.x + delta.x, y: origin!.y + saved.y + delta.y },
      },
    });

    expect(layout.scenarioSizes["s1"]).toEqual(base.scenarioSizes["s1"]);
  });

  it("量測缺漏時退回既有估算，行為與未提供選項一致", () => {
    expect(buildCanvasLayout(singleEntry, { nodeSizes: {}, dragPositions: {} })).toEqual(
      buildCanvasLayout(singleEntry),
    );
  });
});

describe("檢測作業畫布情境框只擴張不縮小（票 32）", () => {
  function twoScenarios(nodes: InspectionCanvasNode[]) {
    return normalizeWorkStructure({
      common_steps: [],
      scenarios: [scenario("s1", "", nodes), scenario("s2")],
    });
  }

  it("內容縮回後情境框維持已達尺寸，並以固定間距推開下方情境", () => {
    const far: InspectionCanvasNode[] = [
      { node_id: "entry-1", kind: "operation", text: "", position: { x: 700, y: 400 } },
    ];
    const grown = buildCanvasLayout(twoScenarios(far));
    const retained = grown.scenarioSizes;
    expect(retained["s1"]?.width).toBeGreaterThan(CANVAS_LAYOUT.scenario.width);

    const near: InspectionCanvasNode[] = [
      { node_id: "entry-1", kind: "operation", text: "", position: { x: 16, y: 64 } },
    ];
    const layout = buildCanvasLayout(twoScenarios(near), { frameSizes: retained });

    expect(layout.scenarioSizes["s1"]).toEqual(retained["s1"]);
    expect(layout.scenarioSizes["s2"]?.width).toBe(retained["s1"]?.width);
    expect(layout.scenarios["s2"]?.y).toBe(
      (layout.scenarios["s1"]?.y ?? 0) + (retained["s1"]?.height ?? 0) + CANVAS_LAYOUT.scenarioGap,
    );
  });

  it("拖曳節點使上方情境框向下擴張時，下方情境以固定間距被推開且框內節點相對位置不變", () => {
    const structure = twoScenarios([{ node_id: "entry-1", kind: "operation", text: "" }]);
    const withNode = normalizeWorkStructure({
      common_steps: [],
      scenarios: [
        scenario("s1", "", [{ node_id: "entry-1", kind: "operation", text: "" }]),
        scenario("s2", "", [{ node_id: "entry-2", kind: "operation", text: "" }]),
      ],
    });
    const base = buildCanvasLayout(withNode);
    const origin = base.scenarios["s1"];
    expect(origin).toBeDefined();

    const layout = buildCanvasLayout(withNode, {
      dragPositions: { "entry-1": { x: (origin?.x ?? 0) + 16, y: (origin?.y ?? 0) + 600 } },
    });

    const first = layout.scenarioSizes["s1"];
    expect(first).toBeDefined();
    expect(layout.scenarios["s2"]?.y).toBe(
      (layout.scenarios["s1"]?.y ?? 0) + (first?.height ?? 0) + CANVAS_LAYOUT.scenarioGap,
    );
    const relativeBefore =
      (base.operations["entry-2"]?.y ?? 0) - (base.scenarios["s2"]?.y ?? 0);
    const relativeAfter =
      (layout.operations["entry-2"]?.y ?? 0) - (layout.scenarios["s2"]?.y ?? 0);
    expect(relativeAfter).toBe(relativeBefore);
    expect(structure.scenarios).toHaveLength(2);
  });

  it("retainFrameSizes 未成長時回傳原物件，避免渲染迴圈", () => {
    const previous = { s1: { width: 480, height: 220 } };
    const same = { s1: { width: 480, height: 220 } };
    expect(retainFrameSizes(previous, same)).toBe(previous);
    expect(retainFrameSizes(previous, { s1: { width: 400, height: 200 } })).toBe(previous);

    const grown = retainFrameSizes(previous, { s1: { width: 480, height: 300 } });
    expect(grown).not.toBe(previous);
    expect(grown["s1"]).toEqual({ width: 480, height: 300 });
    expect(retainFrameSizes(previous, { s2: { width: 500, height: 260 } })["s2"]).toEqual({
      width: 500,
      height: 260,
    });
  });

  it("growFrameSize 只擴張不縮小，未成長時回傳原物件", () => {
    expect(growFrameSize(undefined, { width: 480, height: 240 })).toEqual({
      width: 480,
      height: 240,
    });

    const reached = { width: 480, height: 240 };
    // 兩維都未成長：連物件都不換，呼叫端可以用同一性比較。
    expect(growFrameSize(reached, { width: 480, height: 240 })).toBe(reached);
    expect(growFrameSize(reached, { width: 400, height: 200 })).toBe(reached);
    // 只有單維成長：另一維維持已達尺寸。
    expect(growFrameSize(reached, { width: 520, height: 200 })).toEqual({
      width: 520,
      height: 240,
    });
  });

  it("版面輸出不低於已達尺寸，且與保留合併使用同一條成長規則", () => {
    const far: InspectionCanvasNode[] = [
      { node_id: "entry-1", kind: "operation", text: "", position: { x: 700, y: 400 } },
    ];
    const retained = buildCanvasLayout(twoScenarios(far)).scenarioSizes;

    const near: InspectionCanvasNode[] = [
      { node_id: "entry-1", kind: "operation", text: "", position: { x: 16, y: 64 } },
    ];
    const layout = buildCanvasLayout(twoScenarios(near), { frameSizes: retained });

    // 版面輸出的每一維都不低於該框已達尺寸（與 retainFrameSizes 的判斷同源）。
    for (const [id, size] of Object.entries(layout.scenarioSizes)) {
      const known = retained[id];
      expect(known, id).toBeDefined();
      expect(size.width).toBeGreaterThanOrEqual(known?.width ?? 0);
      expect(size.height).toBeGreaterThanOrEqual(known?.height ?? 0);
    }
    // 內容縮回後把輸出併回保留尺寸，結果仍是原物件（不觸發重繪迴圈）。
    expect(retainFrameSizes(retained, layout.scenarioSizes)).toBe(retained);
  });

  it("拖曳節點向右擴張時全部情境同步同寬", () => {    const structure = normalizeWorkStructure({
      common_steps: [],
      scenarios: [
        scenario("s1", "", [{ node_id: "entry-1", kind: "operation", text: "" }]),
        scenario("s2"),
      ],
    });
    const base = buildCanvasLayout(structure);
    const origin = base.scenarios["s1"];
    expect(origin).toBeDefined();

    const layout = buildCanvasLayout(structure, {
      dragPositions: { "entry-1": { x: (origin?.x ?? 0) + 900, y: (origin?.y ?? 0) + 64 } },
    });

    const first = layout.scenarioSizes["s1"];
    const second = layout.scenarioSizes["s2"];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first?.width).toBeGreaterThan(CANVAS_LAYOUT.scenario.width);
    expect(second?.width).toBe(first?.width);
  });
});
