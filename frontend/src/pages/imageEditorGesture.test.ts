import { describe, expect, it } from "vitest";

import { applyGesture, type Gesture } from "./imageEditorGesture";
import { defaultEditState, type EditState } from "./imageEditState";

function state(overrides: Partial<EditState> = {}): EditState {
  return { ...defaultEditState(800, 600), ...overrides };
}

function gesture(overrides: Partial<Gesture>): Gesture {
  const base = overrides.base ?? state();
  return {
    kind: "draw",
    handle: null,
    annotationId: null,
    startX: 0,
    startY: 0,
    factor: 1,
    startPlane: { x: 100, y: 100 },
    startAngle: 0,
    minPlane: 1,
    drawColor: "#ff3b30",
    base,
    latest: base,
    ...overrides,
  };
}

describe("編輯器手勢分派", () => {
  it("拖曳繪製會在平面上建立一個矩形標註", () => {
    const next = applyGesture(gesture({ annotationId: "new" }), 200, 150, false, null);

    expect(next.annotations).toHaveLength(1);
    expect(next.annotations[0]!.cx).toBeCloseTo(200, 6);
    expect(next.annotations[0]!.cy).toBeCloseTo(175, 6);
    expect(next.annotations[0]!.width).toBeCloseTo(200, 6);
    expect(next.annotations[0]!.height).toBeCloseTo(150, 6);
    expect(next.annotations[0]!.color).toBe("#ff3b30");
  });

  it("平移手勢只改變圖片位移，裁切框不動", () => {
    const base = state({ crop: { x: 100, y: 100, width: 400, height: 300 } });
    const next = applyGesture(gesture({ kind: "crop-pan", base }), 12, -8, false, null);

    expect(next.translate).toEqual({ x: 12, y: -8 });
    expect(next.crop).toEqual(base.crop);
  });

  it("裁切把手手勢使用傳入的比例並限制在圖片範圍內", () => {
    const base = state({ crop: { x: 100, y: 100, width: 400, height: 300 } });
    const next = applyGesture(
      gesture({ kind: "crop-resize", handle: "se", base, startPlane: { x: 500, y: 400 } }),
      1000,
      1000,
      false,
      1,
    );

    expect(next.crop.width).toBeCloseTo(next.crop.height, 3);
    expect(next.crop.x + next.crop.width).toBeLessThanOrEqual(800);
    expect(next.crop.y + next.crop.height).toBeLessThanOrEqual(600);
  });

  it("標註移動手勢換算成內容座標", () => {
    const base = state({
      rotation: 90,
      annotations: [
        {
          annotation_id: "ann",
          cx: 400,
          cy: 300,
          width: 100,
          height: 50,
          rotation: 0,
          color: "#ff0000",
          line_width: 6,
        },
      ],
    });
    const next = applyGesture(
      gesture({ kind: "annotation-move", annotationId: "ann", base }),
      10,
      0,
      false,
      null,
    );

    expect(next.annotations[0]!.cx).toBeCloseTo(400, 6);
    expect(next.annotations[0]!.cy).toBeCloseTo(290, 6);
  });
});
