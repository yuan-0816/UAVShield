import { describe, expect, it } from "vitest";

import {
  PAN_ACTIVATION_DISTANCE_PX,
  panActivationReached,
  panViewport,
} from "./inspectionCanvasPan";

describe("畫布 Ctrl 平移門檻與位移", () => {
  it("移動未達門檻時仍算點擊，不會平移", () => {
    expect(panActivationReached({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe(false);
    expect(
      panActivationReached(
        { x: 10, y: 10 },
        { x: 10 + PAN_ACTIVATION_DISTANCE_PX - 1, y: 10 },
      ),
    ).toBe(false);
    // 對角線以實際距離判斷，不是只看單一軸。
    expect(panActivationReached({ x: 10, y: 10 }, { x: 12, y: 12 })).toBe(false);
  });

  it("移動達到門檻後開始平移，含對角線位移", () => {
    expect(
      panActivationReached({ x: 10, y: 10 }, { x: 10 + PAN_ACTIVATION_DISTANCE_PX, y: 10 }),
    ).toBe(true);
    expect(panActivationReached({ x: 10, y: 10 }, { x: 13, y: 14 })).toBe(true);
  });

  it("平移位移直接加到起始 viewport，縮放比例保持不變", () => {
    expect(
      panViewport({ x: 100, y: 50, zoom: 0.8 }, { x: 20, y: 30 }, { x: 90, y: 10 }),
    ).toEqual({ x: 170, y: 30, zoom: 0.8 });
  });
});
