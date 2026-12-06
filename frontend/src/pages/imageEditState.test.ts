import { describe, expect, it } from "vitest";

import type { ImageEditState } from "../api/inspectionWork";
import {
  ANNOTATION_HANDLES,
  addAnnotationFromPlaneRect,
  annotationPlaneRect,
  annotationStrokeWidth,
  annotationVisible,
  appliedView,
  contentSvgTransform,
  cropModeView,
  defaultAnnotationLineWidth,
  defaultEditState,
  dragAnnotationMove,
  dragAnnotationResize,
  dragCropMove,
  dragCropResize,
  dragPan,
  editStatesEqual,
  flipAxis,
  maxAnnotationLineWidth,
  normalizeAnnotationLineWidth,
  normalizeEditState,
  planeToContent,
  rectCenter,
  resetTransform,
  rotateAnnotationBy,
  rotateAroundCropCenter,
  snapRotation,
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

/** Axis-aligned box of one annotation's rotated rectangle in source pixels. */
function annotationBounds(annotation: EditState["annotations"][number]) {
  const radians = (annotation.rotation * Math.PI) / 180;
  const width =
    Math.abs(annotation.width * Math.cos(radians)) +
    Math.abs(annotation.height * Math.sin(radians));
  const height =
    Math.abs(annotation.width * Math.sin(radians)) +
    Math.abs(annotation.height * Math.cos(radians));
  return {
    x: annotation.cx - width / 2,
    y: annotation.cy - height / 2,
    width,
    height,
  };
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

  it("平移與旋轉後裁切框仍完整落在圖片的軸對齊範圍內", () => {
    const normalized = normalizeEditState(
      state({
        crop: { x: 2, y: 1, width: 3, height: 2 },
        rotation: 30,
        scale: 1.2,
        translate: { x: 5000, y: -4000 },
      }),
    );
    expect(contains(transformedBounds(normalized), normalized.crop)).toBe(true);
    expect(Math.abs(normalized.translate.x)).toBeLessThanOrEqual(8);
    expect(Math.abs(normalized.translate.y)).toBeLessThanOrEqual(4);
  });

  it("平移後拖曳裁切框仍以目前圖片範圍為界", () => {
    const panned = normalizeEditState(
      state({
        crop: { x: 2, y: 1, width: 3, height: 2 },
        rotation: 20,
        translate: { x: 1.5, y: -0.8 },
      }),
    );
    const moved = normalizeEditState(dragCropMove(panned, 100, 100));
    expect(contains(transformedBounds(moved), moved.crop)).toBe(true);
  });

  it("相同狀態不因物件鍵順序不同而被視為變更", () => {
    const first = state({
      annotations: [
        {
          annotation_id: "ann",
          cx: 2,
          cy: 1,
          width: 2,
          height: 1,
          rotation: 0,
          color: "#ff0000",
          line_width: 1,
        },
      ],
    });
    const second = state({
      annotations: [
        {
          line_width: 1,
          color: "#ff0000",
          rotation: 0,
          height: 1,
          width: 2,
          cy: 1,
          cx: 2,
          annotation_id: "ann",
        },
      ],
    });
    expect(JSON.stringify(first) === JSON.stringify(second)).toBe(false);
    expect(editStatesEqual(first, second)).toBe(true);
    expect(editStatesEqual(first, { ...second, rotation: 1 })).toBe(false);
  });

  it("平移與旋轉後的正規化狀態來回比較仍相等", () => {
    const once = normalizeEditState(
      state({
        crop: { x: 2, y: 1, width: 3, height: 2 },
        rotation: 30,
        translate: { x: 400, y: 400 },
      }),
    );
    expect(editStatesEqual(once, normalizeEditState(once))).toBe(true);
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
          line_width: 1,
        },
      ],
    });
    const flipped = flipAxis(base, "x");
    expect(contentSvgTransform(flipped)).toContain("scale(-1,1)");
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
            line_width: 1,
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
            line_width: 1,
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

  it("裁切模式視野納入照片與所有標註的聯集，包含照片外的舊標註", () => {
    const base = state({
      annotations: [
        {
          annotation_id: "far",
          cx: 1000,
          cy: 200,
          width: 200,
          height: 100,
          rotation: 45,
          color: "#ff0000",
          line_width: 1,
        },
      ],
    });
    const framed = cropModeView(base);
    expect(contains(framed, transformedBounds(base))).toBe(true);
    const annotation = annotationBounds(base.annotations[0]!);
    expect(contains(framed, annotation)).toBe(true);
    expect(framed.x + framed.width).toBeGreaterThan(1000);
  });

  it("滾輪縮放只改照片，裁切框維持不變且仍在照片範圍內", () => {
    const base = state({ crop: { x: 2, y: 1, width: 3, height: 2 } });
    for (const factor of [0.5, 1.6]) {
      const zoomed = normalizeEditState(zoomAround(base, factor, { x: 3, y: 2 }));
      expect(zoomed.crop).toEqual(base.crop);
      expect(contains(transformedBounds(zoomed), zoomed.crop)).toBe(true);
    }
  });

  it("裁切框已佔滿照片時，滾輪縮小不得讓裁切框超出照片", () => {
    const base = state({ crop: { x: 0, y: 0, width: 8, height: 4 } });
    const zoomed = normalizeEditState(zoomAround(base, 0.5, { x: 4, y: 2 }));
    expect(zoomed.crop).toEqual(base.crop);
    expect(zoomed.scale).toBeGreaterThanOrEqual(1);
    expect(contains(transformedBounds(zoomed), zoomed.crop)).toBe(true);
  });

  it("框外拖曳只改照片位移，裁切框維持不變", () => {
    const base = state({ crop: { x: 2, y: 1, width: 4, height: 2 } });
    const panned = normalizeEditState(dragPan(base, 1, 1));
    expect(panned.crop).toEqual(base.crop);
    expect(panned.translate).toEqual({ x: 1, y: 1 });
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
          line_width: 1,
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

  it("內容轉換字串以圖片中心為旋轉與縮放基準，且使用合法的 SVG scale", () => {
    // SVG `scale()` has no centre arguments; a four-argument scale makes the
    // browser reject the whole transform list.
    expect(contentSvgTransform(state({}))).toBe(
      "translate(0,0) translate(4,2) rotate(0) scale(1,1) translate(-4,-2)",
    );
    expect(
      contentSvgTransform(state({ translate: { x: 1, y: -2 }, rotation: 30, scale: 1.5 })),
    ).toBe("translate(1,-2) translate(4,2) rotate(30) scale(1.5,1.5) translate(-4,-2)");
    for (const value of [
      contentSvgTransform(state({})),
      contentSvgTransform(state({ rotation: 30, scale: 1.5, flip_x: true })),
    ]) {
      expect(value).not.toMatch(/scale\([^)]*,[^)]*,/);
    }
  });
});

describe("以裁切框中心旋轉", () => {
  it("旋轉 90 度後裁切中心仍對應同一個內容點", () => {
    const base = state({ crop: { x: 2, y: 1, width: 2, height: 2 } });
    const pivot = { x: 3, y: 2 };
    const before = planeToContent(base, pivot);

    const rotated = normalizeEditState(rotateAroundCropCenter(base, 90));
    const after = planeToContent(rotated, rectCenter(rotated.crop));

    expect(rotated.crop).toEqual({ x: 2, y: 1, width: 2, height: 2 });
    expect(after.x).toBeCloseTo(before.x, 4);
    expect(after.y).toBeCloseTo(before.y, 4);
    expect(contains(transformedBounds(rotated), rotated.crop)).toBe(true);
  });

  it("整張圖旋轉 90 度時裁切框以中心等比縮小，不貼邊", () => {
    const base = state({ crop: { x: 0, y: 0, width: 8, height: 4 } });
    const rotated = normalizeEditState(rotateAroundCropCenter(base, 90));

    // 8x4 footprint becomes 4x8; the crop keeps its 2:1 aspect at half size.
    expect(rotated.crop).toEqual({ x: 2, y: 1, width: 4, height: 2 });
    expect(rectCenter(rotated.crop)).toEqual({ x: 4, y: 2 });
    expect(contains(transformedBounds(rotated), rotated.crop)).toBe(true);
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
            line_width: 12,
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

function wideState(overrides: Partial<EditState> = {}): EditState {
  return {
    source_width: 800,
    source_height: 600,
    crop: { x: 0, y: 0, width: 800, height: 600 },
    rotation: 0,
    scale: 1,
    translate: { x: 0, y: 0 },
    flip_x: false,
    flip_y: false,
    annotations: [],
    ...overrides,
  };
}

function annotation(overrides: Partial<EditState["annotations"][number]> = {}) {
  return {
    annotation_id: "ann",
    cx: 400,
    cy: 300,
    width: 100,
    height: 80,
    rotation: 0,
    color: "#ff0000",
    line_width: 6,
    ...overrides,
  };
}

function legacyState(values: Array<"thin" | "medium" | "thick">): ImageEditState {
  return {
    source_width: 800,
    source_height: 600,
    crop: { x: 0, y: 0, width: 800, height: 600 },
    rotation: 0,
    scale: 1,
    translate: { x: 0, y: 0 },
    flip_x: false,
    flip_y: false,
    annotations: values.map((lineWidth, index) => ({
      annotation_id: `ann-${index}`,
      cx: 100 + index * 50,
      cy: 100,
      width: 40,
      height: 30,
      rotation: 0,
      color: "#ff0000",
      line_width: lineWidth,
    })),
  } as ImageEditState;
}

describe("標註像素線寬", () => {
  it("舊的細中粗以原圖短邊百分比換算成像素", () => {
    const converted = toEditState(legacyState(["thin", "medium", "thick"]));
    expect(converted?.annotations.map((entry) => entry.line_width)).toEqual([3, 6, 12]);
  });

  it("預設短邊 1%，夾在 1px 到短邊 3% 之間", () => {
    expect(defaultAnnotationLineWidth(wideState())).toBe(6);
    expect(maxAnnotationLineWidth(wideState())).toBe(18);
    expect(normalizeAnnotationLineWidth(wideState(), 0.2)).toBe(1);
    expect(normalizeAnnotationLineWidth(wideState(), 99)).toBe(18);
  });

  it("數值線寬存檔往返不變，渲染時乘上顯示縮放", () => {
    const normalized = normalizeEditState(
      wideState({ annotations: [annotation({ line_width: 7.5 })] }),
    );
    expect(normalized.annotations[0]?.line_width).toBe(7.5);
    expect(annotationStrokeWidth(wideState({ scale: 2 }), 3)).toBe(6);
  });
});

describe("標註繪製、八個把手與旋轉", () => {
  it("在畫面上拖曳的矩形轉回原圖座標並保持軸對齊", () => {
    const drawn = addAnnotationFromPlaneRect(
      wideState({ rotation: 30 }),
      "new",
      { x: 100, y: 100, width: 200, height: 100 },
      "#ff3b30",
      6,
    );
    const created = drawn.annotations[0]!;
    expect(created.annotation_id).toBe("new");
    expect(created.color).toBe("#ff3b30");
    expect(created.width).toBeCloseTo(200, 4);
    expect(created.height).toBeCloseTo(100, 4);
    const plane = annotationPlaneRect(drawn, created);
    expect(plane.cx).toBeCloseTo(200, 6);
    expect(plane.cy).toBeCloseTo(150, 6);
    expect(plane.rotation).toBeCloseTo(0, 6);
  });

  it("拖曳移動把畫面位移換回原圖座標", () => {
    const base = wideState({ annotations: [annotation()] });
    const moved = dragAnnotationMove(base, "ann", 10, -20).annotations[0]!;
    expect(moved.cx).toBeCloseTo(410, 6);
    expect(moved.cy).toBeCloseTo(280, 6);
  });

  it("移動後把旋轉標註的軸對齊框夾回照片邊界", () => {
    const base = wideState({
      annotations: [annotation({ cx: 60, cy: 60, width: 160, height: 100, rotation: 45 })],
    });
    const moved = dragAnnotationMove(base, "ann", -200, -200).annotations[0]!;
    const bounds = annotationBounds(moved);
    expect(contains({ x: 0, y: 0, width: 800, height: 600 }, bounds)).toBe(true);
  });

  it("縮放後把旋轉標註的軸對齊框夾回照片邊界", () => {
    const base = wideState({
      annotations: [annotation({ cx: 780, cy: 560, width: 100, height: 80, rotation: 45 })],
    });
    const resized = dragAnnotationResize(base, "ann", "se", 200, 200).annotations[0]!;
    expect(contains({ x: 0, y: 0, width: 800, height: 600 }, annotationBounds(resized))).toBe(true);
  });

  it("旋轉後把標註的軸對齊框夾回照片邊界", () => {
    const base = wideState({
      annotations: [annotation({ cx: 760, cy: 580, width: 120, height: 120, rotation: 0 })],
    });
    const rotated = rotateAnnotationBy(base, "ann", 45, false).annotations[0]!;
    expect(contains({ x: 0, y: 0, width: 800, height: 600 }, annotationBounds(rotated))).toBe(true);
  });

  it("繪製超出照片的矩形時，標註完成後被夾回照片邊界", () => {
    const drawn = addAnnotationFromPlaneRect(
      wideState(),
      "new",
      { x: 700, y: 500, width: 400, height: 300 },
      "#ff3b30",
      6,
    );
    const created = drawn.annotations[0]!;
    expect(contains({ x: 0, y: 0, width: 800, height: 600 }, annotationBounds(created))).toBe(true);
  });

  it("八個把手都能縮放，且只改動對應的方向", () => {
    expect(ANNOTATION_HANDLES.map(([handle]) => handle)).toEqual([
      "nw",
      "n",
      "ne",
      "e",
      "se",
      "s",
      "sw",
      "w",
    ]);
    const base = wideState({ annotations: [annotation()] });
    const east = dragAnnotationResize(base, "ann", "e", 20, 5).annotations[0]!;
    expect(east.width).toBe(120);
    expect(east.height).toBe(80);
    const north = dragAnnotationResize(base, "ann", "n", 0, -10).annotations[0]!;
    expect(north.width).toBe(100);
    expect(north.height).toBe(90);
    const corner = dragAnnotationResize(base, "ann", "se", 20, 10).annotations[0]!;
    expect(corner.width).toBe(120);
    expect(corner.height).toBe(90);
  });

  it("縮放尊重標註自身的旋轉", () => {
    const base = wideState({ annotations: [annotation({ rotation: 90 })] });
    // A 90-degree annotation: dragging east on the plane grows its local width
    // through the rotated frame.
    const east = dragAnnotationResize(base, "ann", "e", 0, 10).annotations[0]!;
    expect(east.width).toBeCloseTo(110, 5);
    expect(east.height).toBeCloseTo(80, 5);
  });

  it("旋轉吸附 45 度倍數，門檻約 5 度", () => {
    expect(snapRotation(43)).toBe(45);
    expect(snapRotation(41)).toBe(45);
    expect(snapRotation(39)).toBe(39);
    // Outside the threshold the angle is only wrapped into (-180, 180].
    expect(snapRotation(200)).toBe(-160);
    expect(snapRotation(-2)).toBe(0);
  });

  it("旋轉把手吸附，關閉吸附時保留原始角度", () => {
    const base = wideState({ annotations: [annotation()] });
    const snapped = rotateAnnotationBy(base, "ann", 43, true).annotations[0]!;
    expect(snapped.rotation).toBe(45);
    const free = rotateAnnotationBy(base, "ann", 43, false).annotations[0]!;
    expect(free.rotation).toBe(43);
  });

  it("翻轉後旋轉方向反向套用在標註自身角度", () => {
    const base = wideState({
      flip_x: true,
      annotations: [annotation()],
    });
    const rotated = rotateAnnotationBy(base, "ann", 45, true);
    // The plane rotation reaches 45 through the reversed flip sign.
    expect(annotationPlaneRect(rotated, rotated.annotations[0]!).rotation).toBeCloseTo(45, 5);
  });
});
