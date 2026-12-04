import { describe, expect, it } from "vitest";

import type { ImageEditState } from "../api/inspectionWork";
import {
  annotationPlaneRect,
  annotationVisible,
  appliedView,
  contentSvgTransform,
  cropModeView,
  defaultEditState,
  dragCropMove,
  dragCropResize,
  flipAxis,
  normalizeEditState,
  planeToContent,
  resetTransform,
  toEditState,
  transformedBounds,
  transformedPoint,
  wrapRotation,
  zoomAround,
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
    flip_x: false,
    flip_y: false,
    annotations: [],
  };
  return { ...base, ...overrides } as EditState;
}

function contains(
  outer: { x: number; y: number; width: number; height: number },
  inner: typeof outer,
) {
  const epsilon = 1e-3;
  return (
    inner.x >= outer.x - epsilon &&
    inner.y >= outer.y - epsilon &&
    inner.x + inner.width <= outer.x + outer.width + epsilon &&
    inner.y + inner.height <= outer.y + outer.height + epsilon
  );
}

describe("圖片編輯狀態幾何", () => {
  it("旋轉 90 度不再放大圖片，裁切框縮進旋轉後的軸對齊範圍", () => {
    const normalized = normalizeEditState(state({ rotation: 90 }));
    // 8x4 rotated by 90 degrees becomes a 4x8 footprint centred on (4, 2).
    expect(normalized.scale).toBe(1);
    expect(normalized.crop).toEqual({ x: 2, y: 0, width: 4, height: 4 });
    expect(contains(transformedBounds(normalized), normalized.crop)).toBe(true);
  });

  it("旋轉 45 度允許透明角落，縮放維持 1", () => {
    const footprint = transformedBounds(state({ rotation: 45 }));
    const normalized = normalizeEditState(
      state({
        rotation: 45,
        crop: { x: footprint.x, y: footprint.y, width: footprint.width, height: footprint.height },
      }),
    );
    expect(normalized.scale).toBe(1);
    expect(normalized.crop.width).toBeCloseTo(8.4853, 3);
    expect(normalized.crop.height).toBeCloseTo(8.4853, 3);
    // The crop corners lie outside the rotated image, which is now legal.
    const circle = planeToContent(normalized, {
      x: normalized.crop.x,
      y: normalized.crop.y,
    });
    expect(circle.x < 0 || circle.x > normalized.source_width).toBe(true);
  });

  it("裁切框永遠落在旋轉後圖片的軸對齊範圍內", () => {
    const normalized = normalizeEditState(
      state({
        rotation: 137,
        scale: 1.7,
        crop: { x: -100, y: -100, width: 500, height: 500 },
      }),
    );
    expect(contains(transformedBounds(normalized), normalized.crop)).toBe(true);
  });

  it("平移不得讓圖片完全離開裁切框，但可以露出透明區", () => {
    const normalized = normalizeEditState(
      state({
        // A crop inside the image, then a huge pan pushes the image away.
        crop: { x: 2, y: 1, width: 2, height: 2 },
        translate: { x: 100, y: 100 },
      }),
    );
    const bounds = transformedBounds(normalized);
    expect(bounds.x).toBeLessThan(normalized.crop.x + normalized.crop.width);
    expect(bounds.x + bounds.width).toBeGreaterThan(normalized.crop.x);
    expect(bounds.y).toBeLessThan(normalized.crop.y + normalized.crop.height);
    expect(bounds.y + bounds.height).toBeGreaterThan(normalized.crop.y);
  });

  it("水平翻轉鏡射內容，翻轉兩次回到原狀", () => {
    const base = state({
      annotations: [
        {
          annotation_id: "ann",
          cx: 6,
          cy: 2,
          width: 2,
          height: 1,
          rotation: 0,
          color: "#ff0000",
          line_width: "medium",
        },
      ],
    });
    const flipped = flipAxis(base, "x");
    expect(contentSvgTransform(flipped)).toContain("scale(-1,1,4,2)");
    // The annotation at x=6 mirrors about the image centre x=4.
    expect(annotationPlaneRect(flipped, flipped.annotations[0]!).cx).toBeCloseTo(2, 10);
    // The footprint of a symmetric rectangle is unchanged by a flip.
    expect(transformedBounds(flipped)).toEqual(transformedBounds(base));
    const twice = flipAxis(flipped, "x");
    expect(contentSvgTransform(twice)).toBe(contentSvgTransform(base));
  });

  it("垂直翻轉把旋轉方向反向套用在標註上", () => {
    const flipped = flipAxis(
      state({
        annotations: [
          {
            annotation_id: "ann",
            cx: 2,
            cy: 1,
            width: 2,
            height: 1,
            rotation: 30,
            color: "#ff0000",
            line_width: "medium",
          },
        ],
      }),
      "y",
    );
    // One axis flipped means the annotation's on-plane rotation reverses.
    expect(annotationPlaneRect(flipped, flipped.annotations[0]!).rotation).toBeCloseTo(-30, 10);
  });

  it("把旋轉包進 (-180, 180]", () => {
    expect(wrapRotation(450)).toBe(90);
    expect(wrapRotation(-450)).toBe(-90);
    expect(wrapRotation(180)).toBe(180);
    expect(wrapRotation(-180)).toBe(180);
    expect(wrapRotation(0)).toBe(0);
  });

  it("正規化會整理了註記顏色與自身旋轉", () => {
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

describe("裁切手勢", () => {
  it("八個把手都能改變裁切框且不會超出圖片範圍", () => {
    const base = state({ crop: { x: 2, y: 1, width: 4, height: 2 } });
    const moves: Array<[Parameters<typeof dragCropResize>[1], number, number]> = [
      ["nw", -1, -1],
      ["n", 0, -1],
      ["ne", 1, -1],
      ["e", 1, 0],
      ["se", 1, 1],
      ["s", 0, 1],
      ["sw", -1, 1],
      ["w", -1, 0],
    ];
    for (const [handle, dx, dy] of moves) {
      const next = normalizeEditState(dragCropResize(base, handle, dx, dy, null));
      expect(contains(transformedBounds(next), next.crop)).toBe(true);
      expect(next.crop.width).toBeGreaterThan(0);
      expect(next.crop.height).toBeGreaterThan(0);
    }
  });

  it("邊把手只改一個方向，角色把手同時改兩個方向", () => {
    const base = state({ crop: { x: 2, y: 1, width: 4, height: 2 } });
    const east = dragCropResize(base, "e", 1, 1, null).crop;
    expect(east).toEqual({ x: 2, y: 1, width: 5, height: 2 });
    const south = dragCropResize(base, "s", 1, 1, null).crop;
    expect(south).toEqual({ x: 2, y: 1, width: 4, height: 3 });
    const northWest = dragCropResize(base, "nw", -1, -1, null).crop;
    expect(northWest).toEqual({ x: 1, y: 0, width: 5, height: 3 });
  });

  it("鎖定比例時把手維持比例", () => {
    const base = state({ crop: { x: 2, y: 1, width: 4, height: 2 } });
    const next = dragCropResize(base, "e", 2, 0, 1).crop;
    expect(next.width).toBeCloseTo(next.height, 6);
    const wider = dragCropResize(base, "se", 2, 0, 16 / 9).crop;
    expect(wider.width / wider.height).toBeCloseTo(16 / 9, 3);
  });

  it("拖曳裁切框被夾在圖片範圍內", () => {
    const moved = normalizeEditState(
      dragCropMove(state({ crop: { x: 2, y: 1, width: 4, height: 2 } }), 100, 100),
    );
    expect(contains(transformedBounds(moved), moved.crop)).toBe(true);
  });
});

describe("縮放與視圖", () => {
  it("滾輪縮放以游標位置為錨點", () => {
    const base = state({});
    const anchor = { x: 6, y: 3 };
    const contentPoint = planeToContent(base, anchor);
    const zoomed = zoomAround(base, 2, anchor);
    const moved = transformedPoint(zoomed, contentPoint);
    expect(moved.x).toBeCloseTo(anchor.x, 6);
    expect(moved.y).toBeCloseTo(anchor.y, 6);
  });

  it("裁切模式顯示完整圖片，非裁切模式只顯示裁切結果", () => {
    const base = state({ crop: { x: 2, y: 1, width: 3, height: 2 } });
    expect(appliedView(base)).toEqual({ x: 2, y: 1, width: 3, height: 2 });
    const framed = cropModeView(base);
    const bounds = transformedBounds(base);
    expect(framed.x).toBeLessThan(bounds.x);
    expect(framed.y).toBeLessThan(bounds.y);
    expect(framed.width).toBeGreaterThan(bounds.width);
    expect(framed.height).toBeGreaterThan(bounds.height);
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
    expect(contentSvgTransform(state({}))).toBe("translate(0,0) rotate(0,4,2) scale(1,1,4,2)");
    expect(
      contentSvgTransform(state({ translate: { x: 1, y: -2 }, rotation: 30, scale: 1.5 })),
    ).toBe("translate(1,-2) rotate(30,4,2) scale(1.5,1.5,4,2)");
  });
});

describe("重設操作互相獨立", () => {
  it("重設圖片變換清除裁切、旋轉、翻轉、縮放與位置並保留標註", () => {
    const edited = normalizeEditState(
      state({
        crop: { x: 1, y: 1, width: 4, height: 2 },
        rotation: 45,
        scale: 3,
        flip_x: true,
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
    const reset = normalizeEditState(resetTransform(edited));
    expect(reset.crop).toEqual({ x: 0, y: 0, width: 8, height: 4 });
    expect(reset.rotation).toBe(0);
    expect(reset.scale).toBe(1);
    expect(reset.flip_x).toBe(false);
    expect(reset.flip_y).toBe(false);
    expect(reset.translate).toEqual({ x: 0, y: 0 });
    expect(reset.annotations).toEqual(edited.annotations);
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
      flip_x: false,
      flip_y: false,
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
