import { describe, expect, it } from "vitest";

import { nodeToneClass, nodeToneOf } from "./inspectionNodeTone";

describe("節點色調映射", () => {
  it("操作與判斷節點使用各自的種類色調", () => {
    expect(nodeToneOf("operation", null)).toBe("operation");
    expect(nodeToneOf("decision", null)).toBe("decision");
    expect(nodeToneClass("operation", null)).toBe("inspection-canvas-node--tone-operation");
    expect(nodeToneClass("decision", null)).toBe("inspection-canvas-node--tone-decision");
  });

  it("結果節點依通過、未通過、不適用映射到三種狀態色調", () => {
    expect(nodeToneOf("result", "pass")).toBe("result-pass");
    expect(nodeToneOf("result", "fail")).toBe("result-fail");
    expect(nodeToneOf("result", "not_applicable")).toBe("result-not-applicable");
    expect(nodeToneClass("result", "pass")).toBe("inspection-canvas-node--tone-result-pass");
    expect(nodeToneClass("result", "fail")).toBe("inspection-canvas-node--tone-result-fail");
    expect(nodeToneClass("result", "not_applicable")).toBe(
      "inspection-canvas-node--tone-result-not-applicable",
    );
  });

  it("尚未指定結果種類的結果節點不套用色調", () => {
    expect(nodeToneOf("result", null)).toBeNull();
    expect(nodeToneClass("result", null)).toBe("");
  });
});
