import { describe, expect, it } from "vitest";

import { nodeToneClass } from "./inspectionNodeTone";

describe("節點色調映射", () => {
  it("操作與判斷節點套用各自的種類色調類別", () => {
    expect(nodeToneClass("operation", null)).toBe(
      "inspection-canvas-node inspection-canvas-node--operation inspection-canvas-node--tone-operation",
    );
    expect(nodeToneClass("decision", null)).toBe(
      "inspection-canvas-node inspection-canvas-node--decision inspection-canvas-node--tone-decision",
    );
  });

  it("結果節點依通過、未通過、不適用映射到三種狀態色調", () => {
    expect(nodeToneClass("result", "pass")).toBe(
      "inspection-canvas-node inspection-canvas-node--result inspection-canvas-node--tone-result-pass",
    );
    expect(nodeToneClass("result", "fail")).toBe(
      "inspection-canvas-node inspection-canvas-node--result inspection-canvas-node--tone-result-fail",
    );
    expect(nodeToneClass("result", "not_applicable")).toBe(
      "inspection-canvas-node inspection-canvas-node--result inspection-canvas-node--tone-result-not-applicable",
    );
  });

  it("尚未指定結果種類的結果節點只套用基礎類別，不套用色調", () => {
    expect(nodeToneClass("result", null)).toBe(
      "inspection-canvas-node inspection-canvas-node--result",
    );
  });
});
