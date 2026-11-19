import { describe, expect, it } from "vitest";

import type { ImageEditState } from "../api/inspectionWork";
import {
  annotationPlaneRect,
  annotationVisible,
  clampTranslation,
  contentSvgTransform,
  defaultEditState,
  minScale,
  normalizeEditState,
  toEditState,
  wrapRotation,
  type EditState,
} from "./imageEditState";

function state(overrides: Partial<ImageEditState>): EditState {
  const base: EditState = {
    source_width: 8,
    source_height: 4,
    crop: { x: 0, y: 0, width: 8, height: 4 },
    rotation: 0,
    scale: 1,
    translate: { x: 0, y: 0 },
    annotations: [],
  };
  return { ...base, ...overrides } as EditState;
}

describe("圖片編輯狀態幾何", () => {
  it("旋轉 90 度的滿版裁切需要兩倍縮放才不會露出邊緣", () => {
    // An 8x4 image rotated by 90 degrees becomes 4x8; covering the original
    // 8x4 window then needs exactly scale 2.
    expect(minScale(state({ rotation: 90 }))).toBeCloseTo(2, 10);
    expect(minScale(state({ rotation: 0 }))).toBeCloseTo(1, 10);
  });

  it("平移越遠需要越高的縮放才能覆蓋裁切範圍", () => {
    const base = minScale(state({ rotation: 0 }));
    const pushed = minScale(state({ rotation: 0, translate: { x: 2, y: 0 } }));
    expect(pushed).toBeGreaterThan(base);
  });

  it("把旋轉包進 (-180, 180]", () => {
    expect(wrapRotation(450)).toBe(90);
    expect(wrapRotation(-450)).toBe(-90);
    expect(wrapRotation(180)).toBe(180);
    expect(wrapRotation(-180)).toBe(180);
    expect(wrapRotation(0)).toBe(0);
  });

  it("正規化會把超出邊界的裁切縮回圖內並套用最低縮放", () => {
    const normalized = normalizeEditState(
      state({
        crop: { x: 100, y: -5, width: 6, height: 3 },
        rotation: 450,
        scale: 0.1,
      }),
    );
    expect(normalized.crop).toEqual({ x: 2, y: 0, width: 6, height: 3 });
    expect(normalized.rotation).toBe(90);
    expect(normalized.scale).toBeCloseTo(minScale(normalized), 6);
    expect(normalized.scale).toBeGreaterThanOrEqual(2);
  });

  it("正規化會把無法覆蓋裁切的平移收回可行範圍", () => {
    const normalized = normalizeEditState(
      state({ rotation: 0, scale: 4, translate: { x: 500, y: -500 } }),
    );
    // The image must still cover the full 8x4 crop window.
    expect(minScale({ ...normalized, scale: normalized.scale })).toBeLessThanOrEqual(
      normalized.scale + 1e-9,
    );
    expect(Math.abs(normalized.translate.x)).toBeLessThanOrEqual(16);
    expect(Math.abs(normalized.translate.y)).toBeLessThanOrEqual(8);
  });

  it("平移夾取後仍覆蓋裁切範圍", () => {
    const clamped = clampTranslation(state({ scale: 4, translate: { x: 500, y: 0 } }));
    const after = state({ scale: 4, translate: clamped });
    expect(minScale(after)).toBeLessThanOrEqual(4 + 1e-9);
  });

  it("正規化會把註記顏色轉成小寫並整理自身旋轉", () => {
    const normalized = normalizeEditState(
      state({
        annotations: [
          {
            annotation_id: "ann-1",
            cx: 1,
            cy: 1,
            width: 2,
            height: 2,
            rotation: -270,
            color: "#AABBCC",
            line_width: "thin",
          },
        ],
      }),
    );
    expect(normalized.annotations[0]?.color).toBe("#aabbcc");
    expect(normalized.annotations[0]?.rotation).toBe(90);
  });
});

describe("標註可見性與投影", () => {
  const outside = state({
    crop: { x: 0, y: 0, width: 2, height: 2 },
    annotations: [
      {
        annotation_id: "far",
        cx: 7,
        cy: 3,
        width: 1,
        height: 1,
        rotation: 0,
        color: "#ff0000",
        line_width: "medium",
      },
      {
        annotation_id: "inside",
        cx: 1,
        cy: 1,
        width: 1,
        height: 1,
        rotation: 0,
        color: "#00ff00",
        line_width: "thin",
      },
    ],
  });

  it("完全位於裁切外的標註不渲染，裁切內的標註渲染", () => {
    expect(annotationVisible(outside, outside.annotations[0]!)).toBe(false);
    expect(annotationVisible(outside, outside.annotations[1]!)).toBe(true);
  });

  it("平移後標註跟隨內容，可重新進入裁切範圍", () => {
    const moved = {
      ...outside,
      translate: { x: -6, y: -2 },
      scale: 1,
    };
    expect(annotationVisible(moved, outside.annotations[0]!)).toBe(true);
  });

  it("標註投影後跟隨圖片平移、縮放與旋轉", () => {
    const base = state({
      annotations: [
        {
          annotation_id: "ann",
          cx: 2,
          cy: 1,
          width: 2,
          height: 1,
          rotation: 0,
          color: "#ffffff",
          line_width: "medium",
        },
      ],
    });
    const plain = annotationPlaneRect(base, base.annotations[0]!);
    expect(plain).toMatchObject({ cx: 2, cy: 1, width: 2, height: 1, rotation: 0 });

    const moved = annotationPlaneRect({ ...base, translate: { x: 3, y: 1 } }, base.annotations[0]!);
    expect(moved.cx).toBeCloseTo(5, 10);
    expect(moved.cy).toBeCloseTo(2, 10);

    const zoomed = annotationPlaneRect({ ...base, scale: 2 }, base.annotations[0]!);
    expect(zoomed.width).toBeCloseTo(4, 10);

    const turned = annotationPlaneRect({ ...base, rotation: 90 }, base.annotations[0]!);
    expect(turned.rotation).toBeCloseTo(90, 10);
    // Rotating about the image center (4, 2) moves (2, 1) to (5, 0).
    expect(turned.cx).toBeCloseTo(5, 10);
    expect(turned.cy).toBeCloseTo(0, 10);
  });

  it("內容轉換字串以圖片中心為旋轉與縮放基準", () => {
    expect(contentSvgTransform(state({}))).toBe("translate(0,0) rotate(0,4,2) scale(1,4,2)");
    expect(
      contentSvgTransform(state({ translate: { x: 1, y: -2 }, rotation: 30, scale: 1.5 })),
    ).toBe("translate(1,-2) rotate(30,4,2) scale(1.5,4,2)");
  });
});

describe("重設操作互相獨立", () => {
  it("重設圖片變換只清除裁切、旋轉、縮放與位置並保留標註", () => {
    const edited = normalizeEditState(
      state({
        crop: { x: 1, y: 1, width: 4, height: 2 },
        rotation: 45,
        scale: 3,
        translate: { x: 1, y: 1 },
        annotations: [
          {
            annotation_id: "ann",
            cx: 2,
            cy: 2,
            width: 1,
            height: 1,
            rotation: 10,
            color: "#123456",
            line_width: "thick",
          },
        ],
      }),
    );
    const reset = normalizeEditState({
      ...edited,
      crop: { x: 0, y: 0, width: 8, height: 4 },
      rotation: 0,
      scale: 1,
      translate: { x: 0, y: 0 },
    });
    expect(reset.crop).toEqual({ x: 0, y: 0, width: 8, height: 4 });
    expect(reset.rotation).toBe(0);
    expect(reset.scale).toBe(1);
    expect(reset.translate).toEqual({ x: 0, y: 0 });
    expect(reset.annotations).toEqual(edited.annotations);
  });

  it("移除所有標註只清除標註並保留圖片變換", () => {
    const edited = normalizeEditState(
      state({
        rotation: 45,
        scale: 2,
        annotations: [
          {
            annotation_id: "ann",
            cx: 2,
            cy: 2,
            width: 1,
            height: 1,
            rotation: 0,
            color: "#123456",
            line_width: "medium",
          },
        ],
      }),
    );
    const cleared = { ...edited, annotations: [] };
    expect(cleared.annotations).toEqual([]);
    expect(cleared.rotation).toBe(edited.rotation);
    expect(cleared.scale).toBe(edited.scale);
    expect(cleared.crop).toEqual(edited.crop);
    expect(cleared.translate).toEqual(edited.translate);
  });
});

describe("預設狀態與型別轉換", () => {
  it("預設狀態以整張圖片為裁切且無變換", () => {
    expect(defaultEditState(800, 600)).toEqual({
      source_width: 800,
      source_height: 600,
      crop: { x: 0, y: 0, width: 800, height: 600 },
      rotation: 0,
      scale: 1,
      translate: { x: 0, y: 0 },
      annotations: [],
    });
  });

  it("缺少可選欄位的原始狀態會補上預設值", () => {
    const raw = {
      source_width: 8,
      source_height: 4,
      crop: { x: 0, y: 0, width: 8, height: 4 },
    } as unknown as ImageEditState;
    expect(toEditState(raw)).toEqual(defaultEditState(8, 4));
    expect(toEditState(null)).toBeNull();
  });
});
