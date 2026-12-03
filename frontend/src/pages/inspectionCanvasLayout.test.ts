import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import {
  buildCanvasEdges,
  buildCanvasLayout,
  buildInnerEdges,
  canvasHandlePoint,
  CANVAS_LAYOUT,
  DECISION_OPTION_HANDLE_GEOMETRY,
  figureBlockHeight,
  nodeSize,
  nodeWidth,
  NODE_WIDTH_MAX,
  NODE_WIDTH_MIN,
  normalizeWorkStructure,
  outerEdgeGeometryKey,
  SCENARIO_CONTENT_TOP,
  scenarioConnectionBounds,
  type CanvasScenario,
} from "./inspectionCanvasLayout";
import { ROUTE_CLEARANCE, routeOrthogonalPath, type RoutePoint } from "./inspectionCanvasRouting";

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

  it("外層連線快取只看自己的端點框與共用步驟幾何", () => {
    const stepRects = {
      "step-1": { x: 140, y: 0, width: 200, height: 150 },
    };
    const frameRects = {
      s1: { x: 500, y: 0, width: 480, height: 220 },
      s2: { x: 500, y: 268, width: 480, height: 220 },
    };
    const edge = { source: "s1", target: "system-final" };

    const initial = outerEdgeGeometryKey(edge, frameRects, stepRects);
    const movedUnrelated = outerEdgeGeometryKey(
      edge,
      { ...frameRects, s2: { ...frameRects.s2, width: 620 } },
      stepRects,
    );
    const movedConnected = outerEdgeGeometryKey(
      edge,
      { ...frameRects, s1: { ...frameRects.s1, width: 620 } },
      stepRects,
    );
    const movedStep = outerEdgeGeometryKey(edge, frameRects, {
      ...stepRects,
      "step-1": { ...stepRects["step-1"], width: 260 },
    });

    expect(movedUnrelated).toBe(initial);
    expect(movedConnected).not.toBe(initial);
    expect(movedStep).not.toBe(initial);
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

  it("舊資料的上下連接點在載入與建立邊線時正規化為左進右出", () => {
    const legacy = scenario(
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
    );
    const structure = normalizeWorkStructure({ common_steps: [], scenarios: [legacy] });

    expect(structure.scenarios[0]?.connections[0]).toMatchObject({
      source_handle: "right",
      target_handle: "left",
    });
    expect(buildInnerEdges(scenario("s1", "", [], legacy.connections))).toEqual([
      {
        id: "conn-1",
        source: "entry-1",
        target: "result-1",
        sourceHandle: "right",
        targetHandle: "left",
      },
    ]);
  });

  it("判斷選項連線保留選項連接點，其餘來源與目標正規化為右進左出", () => {
    const structure = normalizeWorkStructure({
      common_steps: [],
      scenarios: [
        scenario(
          "s1",
          "",
          [
            {
              node_id: "decision-1",
              kind: "decision",
              text: "",
              question: "",
              options: [{ option_id: "option-1", text: "" }],
            },
            { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
          ],
          [
            {
              connection_id: "conn-option",
              source_node_id: "decision-1",
              source_option_id: "option-1",
              target_node_id: "result-1",
              source_handle: "bottom",
              target_handle: "right",
            },
          ],
        ),
      ],
    });

    expect(buildInnerEdges(structure.scenarios[0]!)).toEqual([
      {
        id: "conn-option",
        source: "decision-1",
        target: "result-1",
        sourceHandle: "option:option-1",
        targetHandle: "left",
      },
    ]);
    expect(structure.scenarios[0]?.connections[0]).toMatchObject({
      source_handle: "right",
      target_handle: "left",
      source_option_id: "option-1",
    });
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

  it("量測缺漏時退回既有估算，行為與未提供選項一致", () => {
    expect(buildCanvasLayout(singleEntry, { nodeSizes: {}, dragPositions: {} })).toEqual(
      buildCanvasLayout(singleEntry),
    );
  });
});

describe("檢測作業畫布情境框依目前內容雙向縮放（票 02）", () => {
  function twoScenarios(nodes: InspectionCanvasNode[]) {
    return normalizeWorkStructure({
      common_steps: [],
      scenarios: [scenario("s1", "", nodes), scenario("s2")],
    });
  }

  function place(point: { x: number; y: number }): InspectionCanvasNode[] {
    return [{ node_id: "entry-1", kind: "operation", text: "", position: point }];
  }

  it("節點向外拖曳時框立即擴張，拖回內側時同一輪立即縮小並拉近下方情境", () => {
    const out = buildCanvasLayout(twoScenarios(place({ x: 700, y: 400 })));
    expect(out.scenarioSizes["s1"]).toEqual({
      width: 700 + CANVAS_LAYOUT.operation.width + CANVAS_LAYOUT.scenarioPadding,
      height: 400 + CANVAS_LAYOUT.operation.height + CANVAS_LAYOUT.scenarioPadding,
    });
    expect(out.scenarios["s2"]?.y).toBe(
      (out.scenarioSizes["s1"]?.height ?? 0) + CANVAS_LAYOUT.scenarioGap,
    );

    const back = buildCanvasLayout(twoScenarios(place({ x: 16, y: 64 })));
    expect(back.scenarioSizes["s1"]).toEqual({
      width: CANVAS_LAYOUT.scenario.width,
      height: CANVAS_LAYOUT.scenario.height,
    });
    expect(back.scenarios["s2"]?.y).toBe(CANVAS_LAYOUT.scenario.height + CANVAS_LAYOUT.scenarioGap);
  });

  it("刪除節點後情境框、後續情境與外層節點立即收斂", () => {
    const before = buildCanvasLayout(twoScenarios(place({ x: 700, y: 400 })));
    const after = buildCanvasLayout(twoScenarios([]));

    expect(before.scenarioSizes["s1"]?.height).toBeGreaterThan(CANVAS_LAYOUT.scenario.height);
    expect(after.scenarioSizes["s1"]).toEqual({
      width: CANVAS_LAYOUT.scenario.width,
      height: CANVAS_LAYOUT.scenario.height,
    });
    expect(after.scenarios["s2"]).toEqual({
      x: after.scenarios["s1"]?.x,
      y: CANVAS_LAYOUT.scenario.height + CANVAS_LAYOUT.scenarioGap,
    });
    const stackHeight = CANVAS_LAYOUT.scenario.height * 2 + CANVAS_LAYOUT.scenarioGap;
    expect(after.start.y).toBe(stackHeight / 2 - CANVAS_LAYOUT.start.height / 2);
  });

  it("空情境與只有單一節點的情境維持最小尺寸與固定內距", () => {
    const empty = buildCanvasLayout(twoScenarios([])).scenarioSizes["s1"];
    expect(empty).toEqual({
      width: CANVAS_LAYOUT.scenario.width,
      height: CANVAS_LAYOUT.scenario.height,
    });

    const single = buildCanvasLayout(twoScenarios(place({ x: 16, y: 64 })));
    expect(single.scenarioSizes["s1"]).toEqual(empty);
  });

  it("最寬情境縮回時所有情境同步變窄，情境順序不變", () => {
    const wide = buildCanvasLayout(twoScenarios(place({ x: 900, y: 64 })));
    expect(wide.scenarioSizes["s1"]?.width).toBeGreaterThan(CANVAS_LAYOUT.scenario.width);
    expect(wide.scenarioSizes["s2"]?.width).toBe(wide.scenarioSizes["s1"]?.width);

    const narrow = buildCanvasLayout(twoScenarios(place({ x: 16, y: 64 })));
    expect(narrow.scenarioSizes["s1"]?.width).toBe(CANVAS_LAYOUT.scenario.width);
    expect(narrow.scenarioSizes["s2"]?.width).toBe(CANVAS_LAYOUT.scenario.width);
    expect(Object.keys(narrow.scenarios)).toEqual(["s1", "s2"]);
  });

  it("起始點、專案共用步驟與最終結果依目前堆疊高度置中", () => {
    const structure = normalizeWorkStructure({
      common_steps: [step("step-1")],
      scenarios: [scenario("s1", "", place({ x: 700, y: 400 }))],
    });
    const grown = buildCanvasLayout(structure);
    const height = grown.scenarioSizes["s1"]?.height ?? 0;
    expect(grown.start.y).toBe(height / 2 - CANVAS_LAYOUT.start.height / 2);
    expect(grown.final.y).toBe(height / 2 - CANVAS_LAYOUT.final.height / 2);
    expect(grown.steps["step-1"]?.y).toBe(height / 2 - CANVAS_LAYOUT.step.height / 2);

    const shrunk = buildCanvasLayout(
      normalizeWorkStructure({
        common_steps: [step("step-1")],
        scenarios: [scenario("s1", "", place({ x: 16, y: 64 }))],
      }),
    );
    expect(shrunk.start.y).toBe(CANVAS_LAYOUT.scenario.height / 2 - CANVAS_LAYOUT.start.height / 2);
    expect(shrunk.steps["step-1"]?.y).toBe(
      CANVAS_LAYOUT.scenario.height / 2 - CANVAS_LAYOUT.step.height / 2,
    );
  });

  it("同時拖曳多個已選節點時框包住最外側內容", () => {
    const structure = normalizeWorkStructure({
      common_steps: [],
      scenarios: [
        scenario("s1", "", [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "entry-2", kind: "operation", text: "" },
        ]),
      ],
    });
    const base = buildCanvasLayout(structure);
    const origin = base.scenarios["s1"];
    expect(origin).toBeDefined();

    const layout = buildCanvasLayout(structure, {
      dragPositions: {
        "entry-1": { x: (origin?.x ?? 0) + 300, y: (origin?.y ?? 0) + 64 },
        "entry-2": { x: (origin?.x ?? 0) + 640, y: (origin?.y ?? 0) + 64 },
      },
    });

    expect(layout.scenarioSizes["s1"]?.width).toBe(
      640 + CANVAS_LAYOUT.operation.width + CANVAS_LAYOUT.scenarioPadding,
    );
  });

  it("版面重算只回傳版面資料，不含視窗或縮放狀態", () => {
    const layout = buildCanvasLayout(twoScenarios(place({ x: 700, y: 400 })));
    expect(Object.keys(layout).sort()).toEqual([
      "addCommonStep",
      "final",
      "operations",
      "scenarioRoutes",
      "scenarioSizes",
      "scenarios",
      "start",
      "steps",
    ]);
  });
});

describe("檢測作業畫布情境框往左成長與上內距停止（票 08、票 20）", () => {
  function flowStructure(
    nodes: InspectionCanvasNode[] = [{ node_id: "entry-1", kind: "operation", text: "" }],
    connections: NonNullable<InspectionScenario["connections"]> = [],
  ) {
    return normalizeWorkStructure({
      common_steps: [step("step-1")],
      scenarios: [scenario("s1", "", nodes, connections), scenario("s2")],
    });
  }

  const placed = (x: number, y: number): InspectionCanvasNode[] => [
    { node_id: "entry-1", kind: "operation", text: "", position: { x, y } },
  ];

  it("節點往左拖時整欄情境框一起左移，節點留在指標位置", () => {
    const structure = flowStructure();
    const base = buildCanvasLayout(structure);
    const baseX = base.scenarios["s1"]?.x ?? 0;
    const target = { x: baseX - 40, y: 64 };

    const layout = buildCanvasLayout(structure, {
      dragPositions: { "entry-1": target },
    });

    // 需要 40（既有內距外的位移）+ 16（固定內距）的左移。
    expect(layout.scenarios["s1"]?.x).toBe(baseX - 56);
    expect(layout.scenarios["s2"]?.x).toBe(baseX - 56);
    expect(layout.operations["entry-1"]).toEqual(target);
    expect((layout.scenarios["s1"]?.x ?? 0) + CANVAS_LAYOUT.scenarioPadding).toBe(target.x);
    expect(baseX - (layout.scenarios["s1"]?.x ?? 0)).toBeLessThanOrEqual(CANVAS_LAYOUT.columnGap);
  });

  it("左側可移動的欄距用盡後，節點停在情境框固定內距", () => {
    const structure = flowStructure();
    const base = buildCanvasLayout(structure);
    const baseX = base.scenarios["s1"]?.x ?? 0;
    const target = { x: baseX - CANVAS_LAYOUT.columnGap - 200, y: 64 };

    const layout = buildCanvasLayout(structure, {
      dragPositions: { "entry-1": target },
    });
    const limitX = baseX - CANVAS_LAYOUT.columnGap;

    expect(layout.scenarios["s1"]?.x).toBe(limitX);
    expect(layout.scenarios["s2"]?.x).toBe(limitX);
    expect(layout.operations["entry-1"]?.x).toBe(limitX + CANVAS_LAYOUT.scenarioPadding);
    expect(layout.operations["entry-1"]?.x).not.toBe(target.x);
  });

  it("節點往上拖時停在情境框上內距，框頂與外層節點維持原位", () => {
    const structure = flowStructure(placed(16, 64));
    const base = buildCanvasLayout(structure);
    const baseX = base.scenarios["s1"]?.x ?? 0;
    const baseSecondY = base.scenarios["s2"]?.y ?? 0;
    const target = { x: baseX + 16, y: -100 };

    const layout = buildCanvasLayout(structure, {
      dragPositions: { "entry-1": target },
    });

    // 往上不再推動整欄：框頂留在 0，節點停在標題列 48 + 內距 16，
    // 後續情境與外層起始點、共用步驟、最終結果都不動（票 20）。
    expect(layout.scenarios["s1"]?.y).toBe(0);
    expect(layout.scenarios["s2"]?.y).toBe(baseSecondY);
    expect(layout.operations["entry-1"]).toEqual({ x: target.x, y: SCENARIO_CONTENT_TOP });
    expect(layout.operations["entry-1"]?.y).toBeGreaterThan(target.y);
    expect(layout.start.y).toBe(base.start.y);
    expect(layout.steps["step-1"]?.y).toBe(base.steps["step-1"]?.y);
    expect(layout.final.y).toBe(base.final.y);
    expect(layout.final.x).toBe(base.final.x);
  });

  it("往右與往下拖曳維持原本的右／下緣成長，不移動欄位原點", () => {
    const structure = flowStructure();
    const base = buildCanvasLayout(structure);
    const baseX = base.scenarios["s1"]?.x ?? 0;
    const target = { x: baseX + 700, y: 400 };

    const layout = buildCanvasLayout(structure, {
      dragPositions: { "entry-1": target },
    });

    expect(layout.scenarios["s1"]?.x).toBe(baseX);
    expect(layout.scenarios["s1"]?.y).toBe(0);
    expect(layout.operations["entry-1"]).toEqual(target);
    expect(layout.scenarioSizes["s1"]?.width).toBe(
      700 + CANVAS_LAYOUT.operation.width + CANVAS_LAYOUT.scenarioPadding,
    );
    expect(layout.scenarioSizes["s1"]?.height).toBe(
      400 + CANVAS_LAYOUT.operation.height + CANVAS_LAYOUT.scenarioPadding,
    );
  });

  it("放開後保留左側欄位位移，框頂仍留在原位", () => {
    const structure = flowStructure(placed(16, 64));
    const base = buildCanvasLayout(structure);
    const baseX = base.scenarios["s1"]?.x ?? 0;

    const layout = buildCanvasLayout(structure, {
      columnShift: { left: 56 },
    });

    expect(layout.scenarios["s1"]?.x).toBe(baseX - 56);
    expect(layout.scenarios["s1"]?.y).toBe(0);
    expect(layout.operations["entry-1"]).toEqual({ x: baseX - 40, y: SCENARIO_CONTENT_TOP });
    expect(layout.start.y).toBe(base.start.y);
    expect(layout.final.y).toBe(base.final.y);
  });

  it("拖曳節點的左側連線留在內容區內，不再推動整欄左移", () => {
    const nodes: InspectionCanvasNode[] = [
      { node_id: "entry-1", kind: "operation", text: "", position: { x: 16, y: 64 } },
      { node_id: "entry-2", kind: "operation", text: "", position: { x: 500, y: 64 } },
    ];
    const structure = flowStructure(nodes, [
      {
        connection_id: "conn-1",
        source_node_id: "entry-2",
        target_node_id: "entry-1",
        source_handle: "right",
        target_handle: "left",
      },
    ]);
    const base = buildCanvasLayout(structure);
    const baseX = base.scenarios["s1"]?.x ?? 0;
    const target = { x: baseX + 16, y: 64 };

    const layout = buildCanvasLayout(structure, {
      dragPositions: { "entry-1": target },
    });

    // 繞線被限制在情境框內容區內；框維持原位，節點停在固定內距。
    expect(layout.scenarios["s1"]?.x).toBe(baseX);
    expect(layout.operations["entry-1"]).toEqual(target);
  });
});

describe("檢測作業畫布連線參與情境框尺寸（票 03、票 21）", () => {
  const routed = [
    { node_id: "entry-1", kind: "operation" as const, text: "", position: { x: 400, y: 400 } },
    { node_id: "entry-2", kind: "operation" as const, text: "", position: { x: 16, y: 100 } },
  ];
  const connection: NonNullable<InspectionScenario["connections"]>[number] = {
    connection_id: "conn-1",
    source_node_id: "entry-1",
    target_node_id: "entry-2",
    source_handle: "right",
    target_handle: "left",
  };

  function routedStructure(connections: NonNullable<InspectionScenario["connections"]>) {
    return normalizeWorkStructure({
      common_steps: [],
      scenarios: [scenario("s1", "", routed, connections), scenario("s2")],
    });
  }

  it("連線淨空超出節點右緣時，框包住繞線邊界與固定內距", () => {
    const layout = buildCanvasLayout(routedStructure([connection]));
    const nodeRight = 400 + CANVAS_LAYOUT.operation.width;
    const routeClearanceRight = nodeRight + ROUTE_CLEARANCE;

    expect(layout.scenarioSizes["s1"]?.width).toBe(
      routeClearanceRight + CANVAS_LAYOUT.scenarioPadding,
    );
    expect(layout.scenarioSizes["s1"]?.width).toBeGreaterThan(
      nodeRight + CANVAS_LAYOUT.scenarioPadding,
    );
    expect(layout.scenarios["s2"]?.y).toBe(
      (layout.scenarioSizes["s1"]?.height ?? 0) + CANVAS_LAYOUT.scenarioGap,
    );
  });

  it("情境框右緣等於實際繞線邊界加上固定內距", () => {
    const layout = buildCanvasLayout(routedStructure([connection]));
    const origin = layout.scenarios["s1"];
    const sourcePosition = layout.operations["entry-1"];
    const targetPosition = layout.operations["entry-2"];
    expect(origin).toBeDefined();
    expect(sourcePosition).toBeDefined();
    expect(targetPosition).toBeDefined();
    if (origin === undefined || sourcePosition === undefined || targetPosition === undefined)
      return;
    const sourceSize = nodeSize("operation");
    const targetSize = nodeSize("operation");
    const route = routeOrthogonalPath({
      source: {
        point: canvasHandlePoint({ position: sourcePosition, size: sourceSize }, "right"),
        side: "right",
        card: { ...sourcePosition, ...sourceSize },
      },
      target: {
        point: canvasHandlePoint({ position: targetPosition, size: targetSize }, "left"),
        side: "left",
        card: { ...targetPosition, ...targetSize },
      },
      obstacles: [],
      bounds: {
        left: origin.x + CANVAS_LAYOUT.routeContentLeft,
        top: origin.y + SCENARIO_CONTENT_TOP,
      },
    });

    expect(layout.scenarioSizes["s1"]?.width).toBeCloseTo(
      route.bounds.right - origin.x + CANVAS_LAYOUT.scenarioPadding,
      5,
    );
  });

  it("刪除連線後框依節點邊界收斂，順序與統一寬度不變", () => {
    const withEdge = buildCanvasLayout(routedStructure([connection]));
    const withoutEdge = buildCanvasLayout(routedStructure([]));

    expect(withoutEdge.scenarioSizes["s1"]?.width).toBe(
      400 + CANVAS_LAYOUT.operation.width + CANVAS_LAYOUT.scenarioPadding,
    );
    expect(withoutEdge.scenarioSizes["s1"]?.width).toBeLessThan(
      withEdge.scenarioSizes["s1"]?.width ?? 0,
    );
    expect(Object.keys(withoutEdge.scenarios)).toEqual(["s1", "s2"]);
    expect(withoutEdge.scenarioSizes["s2"]?.width).toBe(withoutEdge.scenarioSizes["s1"]?.width);
  });

  it("節點高度降低後框依新的量測縮小", () => {
    const measured = buildCanvasLayout(routedStructure([connection]), {
      nodeSizes: {
        "entry-1": { width: 200, height: 500 },
        "entry-2": { width: 200, height: 100 },
      },
    });
    const shrunk = buildCanvasLayout(routedStructure([connection]), {
      nodeSizes: {
        "entry-1": { width: 200, height: 132 },
        "entry-2": { width: 200, height: 100 },
      },
    });

    expect(measured.scenarioSizes["s1"]?.height).toBe(400 + 500 + CANVAS_LAYOUT.scenarioPadding);
    expect(shrunk.scenarioSizes["s1"]?.height).toBe(400 + 132 + CANVAS_LAYOUT.scenarioPadding);
    expect(shrunk.scenarioSizes["s1"]?.width).toBe(measured.scenarioSizes["s1"]?.width);
  });

  it("決策選項連線自該選項列繞行，框邊界等於實際路徑邊界", () => {
    const optionIds = ["option-1", "option-2", "option-3"];
    const decisionNode = {
      node_id: "decision-1",
      kind: "decision" as const,
      text: "",
      question: "",
      options: optionIds.map((optionId) => ({ option_id: optionId, text: "" })),
      position: { x: 500, y: 64 },
    };
    const targetNode = {
      node_id: "target-1",
      kind: "operation" as const,
      text: "",
      position: { x: 1000, y: 64 },
    };
    const decisionEntry = {
      position: { x: 500, y: 64 },
      size: nodeSize("decision", optionIds.length),
      kind: "decision" as const,
      optionIds,
    };
    const targetEntry = {
      position: { x: 1000, y: 64 },
      size: nodeSize("operation"),
      kind: "operation" as const,
    };
    const bounds = scenarioConnectionBounds(
      scenario(
        "s1",
        "",
        [decisionNode, targetNode],
        [
          {
            connection_id: "conn-option",
            source_node_id: "decision-1",
            source_option_id: "option-3",
            target_node_id: "target-1",
            source_handle: "right",
            target_handle: "left",
          },
        ],
      ),
      { "decision-1": decisionEntry, "target-1": targetEntry },
    );
    const route = routeOrthogonalPath({
      source: {
        point: canvasHandlePoint(decisionEntry, "right", "option-3"),
        side: "right",
        card: {
          x: 500,
          y: 64,
          width: decisionEntry.size.width,
          height: decisionEntry.size.height,
        },
      },
      target: {
        point: canvasHandlePoint(targetEntry, "left"),
        side: "left",
        card: {
          x: 1000,
          y: 64,
          width: targetEntry.size.width,
          height: targetEntry.size.height,
        },
      },
      obstacles: [],
      bounds: { left: CANVAS_LAYOUT.routeContentLeft, top: SCENARIO_CONTENT_TOP },
    });

    expect(bounds.right).toBeCloseTo(route.bounds.right, 5);
    expect(bounds.bottom).toBeCloseTo(route.bounds.bottom, 5);
  });

  it("決策選項不是中間列時使用該列高度，換選項不會重用舊框邊界", () => {
    const optionIds = ["option-1", "option-2", "option-3"];
    const decisionEntry = {
      position: { x: 500, y: 64 },
      size: nodeSize("decision", optionIds.length),
      kind: "decision" as const,
      optionIds,
    };
    const targetEntry = {
      position: { x: 1000, y: 64 },
      size: nodeSize("operation"),
      kind: "operation" as const,
    };
    const targetNode = {
      node_id: "target-1",
      kind: "operation" as const,
      text: "",
      position: { x: 1000, y: 64 },
    };
    const decisionNode = {
      node_id: "decision-1",
      kind: "decision" as const,
      text: "",
      question: "",
      options: optionIds.map((optionId) => ({ option_id: optionId, text: "" })),
      position: { x: 500, y: 64 },
    };
    const cache = new Map<
      string,
      { signature: string; right: number; bottom: number; routes: Map<string, RoutePoint[]> }
    >();
    const boundsFor = (optionId: string) =>
      scenarioConnectionBounds(
        scenario(
          "s1",
          "",
          [decisionNode, targetNode],
          [
            {
              connection_id: "conn-option",
              source_node_id: "decision-1",
              source_option_id: optionId,
              target_node_id: "target-1",
              source_handle: "right",
              target_handle: "left",
            },
          ],
        ),
        { "decision-1": decisionEntry, "target-1": targetEntry },
        cache,
      );
    const expectedThirdY =
      64 +
      DECISION_OPTION_HANDLE_GEOMETRY.top +
      DECISION_OPTION_HANDLE_GEOMETRY.row * 2 +
      DECISION_OPTION_HANDLE_GEOMETRY.row / 2;

    expect(canvasHandlePoint(decisionEntry, "right", "option-3")).toEqual({
      x: 500 + decisionEntry.size.width,
      y: expectedThirdY,
    });
    expect(canvasHandlePoint(decisionEntry, "right", "option-3").y).not.toBe(
      canvasHandlePoint(decisionEntry, "right", "option-1").y,
    );

    const first = boundsFor("option-1");
    const third = boundsFor("option-3");
    expect(third.bottom).toBeGreaterThan(first.bottom);
  });

  it("無連線、單節點與空情境仍維持最小尺寸與一致內距", () => {
    const noEdges = buildCanvasLayout(routedStructure([])).scenarioSizes["s1"];
    expect(noEdges?.height).toBe(
      400 + CANVAS_LAYOUT.operation.height + CANVAS_LAYOUT.scenarioPadding,
    );

    const single = buildCanvasLayout(
      normalizeWorkStructure({
        common_steps: [],
        scenarios: [scenario("s1", "", [{ node_id: "single", kind: "operation", text: "" }], [])],
      }),
    ).scenarioSizes["s1"];
    const empty = buildCanvasLayout(
      normalizeWorkStructure({ common_steps: [], scenarios: [scenario("s1")] }),
    ).scenarioSizes["s1"];

    expect(single).toEqual({
      width: CANVAS_LAYOUT.scenario.width,
      height: CANVAS_LAYOUT.scenario.height,
    });
    expect(empty).toEqual(single);
  });
});

describe("節點寬度可調（票 04、圖組顯示票 01）", () => {
  it("操作、結果與共用步驟節點未設定寬度時預設 350", () => {
    expect(nodeWidth({ node_id: "n", kind: "operation", text: "" })).toBe(350);
    expect(nodeWidth({ node_id: "n", kind: "result", text: "" })).toBe(350);
    expect(nodeSize("operation", 0, 0).width).toBe(350);
    expect(nodeSize("result", 0, 0).width).toBe(350);
    expect(nodeWidth({ node_id: "n", kind: "result", text: "", width: 360 })).toBe(360);
    expect(nodeSize("operation", 0, 0, 360).width).toBe(360);
    expect(nodeSize("result", 0, 0, 360).width).toBe(360);
  });

  it("寬度限制在 200 到 480 之間", () => {
    expect(nodeWidth({ node_id: "n", kind: "operation", text: "", width: 120 })).toBe(
      NODE_WIDTH_MIN,
    );
    expect(nodeWidth({ node_id: "n", kind: "operation", text: "", width: 900 })).toBe(
      NODE_WIDTH_MAX,
    );
    expect(nodeSize("operation", 0, 0, 900).width).toBe(NODE_WIDTH_MAX);
  });

  it("判定節點和其他節點一樣可調寬，未設定時預設 350", () => {
    expect(nodeWidth({ node_id: "d", kind: "decision", text: "" })).toBe(350);
    expect(nodeWidth({ node_id: "d", kind: "decision", text: "", width: 400 })).toBe(400);
    expect(nodeSize("decision", 1, 0, 400).width).toBe(400);
    expect(nodeSize("decision", 1, 0).width).toBe(350);
    expect(nodeWidth({ node_id: "d", kind: "decision", text: "", width: 120 })).toBe(
      NODE_WIDTH_MIN,
    );
    expect(nodeWidth({ node_id: "d", kind: "decision", text: "", width: 900 })).toBe(
      NODE_WIDTH_MAX,
    );
  });

  it("變寬的操作節點把下一個預設位置節點往右推，不重疊", () => {
    const layout = buildCanvasLayout(
      normalizeWorkStructure({
        common_steps: [],
        scenarios: [
          scenario("s1", "", [
            { node_id: "entry-1", kind: "operation", text: "", width: 420 },
            { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
          ]),
        ],
      }),
    );

    const entry = layout.operations["entry-1"];
    const result = layout.operations["result-1"];
    expect(entry).toBeDefined();
    expect(result).toBeDefined();
    if (entry === undefined || result === undefined) return;
    expect(result.x).toBe(entry.x + 420 + CANVAS_LAYOUT.nodeGap);
  });

  it("變寬的節點讓情境框同步加寬", () => {
    const layout = buildCanvasLayout(
      normalizeWorkStructure({
        common_steps: [],
        scenarios: [
          scenario("s1", "", [{ node_id: "entry-1", kind: "operation", text: "", width: 460 }]),
        ],
      }),
    );

    const frame = layout.scenarios["s1"];
    const entry = layout.operations["entry-1"];
    const size = layout.scenarioSizes["s1"];
    expect(frame).toBeDefined();
    expect(entry).toBeDefined();
    expect(size).toBeDefined();
    if (frame === undefined || entry === undefined || size === undefined) return;
    expect(entry.x + 460 + CANVAS_LAYOUT.scenarioPadding).toBeLessThanOrEqual(frame.x + size.width);
    expect(size.width).toBeGreaterThan(CANVAS_LAYOUT.scenario.width);
  });

  it("變寬的共用步驟把下一個步驟與情境欄往右推", () => {
    const layout = buildCanvasLayout(
      normalizeWorkStructure({
        common_steps: [
          { node_id: "step-1", kind: "operation", text: "", width: 440 },
          { node_id: "step-2", kind: "operation", text: "" },
        ],
        scenarios: [scenario("s1")],
      }),
    );

    const first = layout.steps["step-1"];
    const second = layout.steps["step-2"];
    const frame = layout.scenarios["s1"];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(frame).toBeDefined();
    if (first === undefined || second === undefined || frame === undefined) return;
    expect(second.x).toBe(first.x + 440 + CANVAS_LAYOUT.stepGap);
    expect(frame.x).toBeGreaterThan(second.x + CANVAS_LAYOUT.operation.width);
  });
});

describe("圖組區塊高度估算", () => {
  function figureNode(groups: NonNullable<InspectionCanvasNode["figure_groups"]>) {
    return {
      node_id: "step-1",
      kind: "operation",
      text: "",
      figure_groups: groups,
    } satisfies InspectionCanvasNode;
  }

  it("單欄空圖組含標題、縮圖列、控制列與拖入提示，不含已移除的圖說列", () => {
    const node = figureNode([{ group_id: "group-a", layout: "single", caption: "" }]);

    // 標題 26 + 縮圖列 60 + 控制列 28 + 拖入提示 20 + 群組間距 6 + 圖組間距 6
    expect(figureBlockHeight(node)).toBe(146);
    expect(CANVAS_LAYOUT).not.toHaveProperty("figureGroupCaption");
    expect(CANVAS_LAYOUT.figureGroupControls).toBe(28);
  });

  it("雙欄圖組依實際列數累加縮圖高度", () => {
    const node = figureNode([
      {
        group_id: "group-a",
        layout: "double",
        caption: "",
        usages: [
          { usage_id: "usage-1", material_id: "photo-1" },
          { usage_id: "usage-2", material_id: "photo-2" },
          { usage_id: "usage-3", material_id: "photo-3" },
        ],
      },
    ]);

    // 標題 26 + 兩列縮圖 120 + 控制列 28 + 拖入提示 20 + 群組間距 6 + 圖組間距 6
    expect(figureBlockHeight(node)).toBe(206);
  });
});
