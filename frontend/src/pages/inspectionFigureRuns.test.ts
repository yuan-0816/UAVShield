import { describe, expect, it } from "vitest";

import type { JSONContent } from "@tiptap/core";

import { FIELD_TOKEN_END, FIELD_TOKEN_START } from "./inspectionFieldTokens";
import { figureRunPositions } from "./inspectionFigureRuns";
import { stepTextToDoc } from "./inspectionStepText";

const figure = (id: string) => `${FIELD_TOKEN_START}g:${id}${FIELD_TOKEN_END}`;
const field = (id: string) => `${FIELD_TOKEN_START}f:${id}${FIELD_TOKEN_END}`;

/** Run positions of every figure atom, paragraph by paragraph, as parsed text. */
function runPositions(text: string): Array<Array<{ first: boolean; trailingSeparator: boolean }>> {
  return (stepTextToDoc(text).content ?? []).map((paragraph) =>
    figureRunPositions(paragraph.content ?? []).filter(
      (position): position is { first: boolean; trailingSeparator: boolean } => position !== null,
    ),
  );
}

describe("圖號引用的合併分組", () => {
  it("兩個緊鄰的圖號同屬一組：只有第一個帶如圖，第一個帶尾隨、", () => {
    expect(runPositions(`${figure("g1")}${figure("g2")}`)).toEqual([
      [
        { first: true, trailingSeparator: true },
        { first: false, trailingSeparator: false },
      ],
    ]);
  });

  it("三個以上緊鄰的圖號仍合併成同一組", () => {
    expect(runPositions(`${figure("g1")}${figure("g2")}${figure("g3")}`)).toEqual([
      [
        { first: true, trailingSeparator: true },
        { first: false, trailingSeparator: true },
        { first: false, trailingSeparator: false },
      ],
    ]);
  });

  it("圖號之間有文字時分成不同組，各自帶如圖", () => {
    expect(runPositions(`${figure("g1")} 與 ${figure("g2")}`)).toEqual([
      [
        { first: true, trailingSeparator: false },
        { first: true, trailingSeparator: false },
      ],
    ]);
  });

  it("圖號之間只有空白也分成不同組", () => {
    expect(runPositions(`${figure("g1")} ${figure("g2")}`)).toEqual([
      [
        { first: true, trailingSeparator: false },
        { first: true, trailingSeparator: false },
      ],
    ]);
  });

  it("圖號之間有換行時分成不同段落，兩者都是開頭", () => {
    expect(runPositions(`${figure("g1")}\n${figure("g2")}`)).toEqual([
      [{ first: true, trailingSeparator: false }],
      [{ first: true, trailingSeparator: false }],
    ]);
  });

  it("圖號之間夾著欄位原子時也分成不同組", () => {
    expect(runPositions(`${figure("g1")}${field("f1")}${figure("g2")}`)).toEqual([
      [
        { first: true, trailingSeparator: false },
        { first: true, trailingSeparator: false },
      ],
    ]);
  });

  it("刪除同組第一個圖號後，下一個成為開頭", () => {
    const paragraph = stepTextToDoc(`${figure("g1")}${figure("g2")}`).content?.[0];
    const content = (paragraph?.content ?? []) as JSONContent[];
    const remaining = figureRunPositions(content.slice(1));
    expect(remaining).toEqual([{ first: true, trailingSeparator: false }]);
  });

  it("非圖號節點不帶分組位置", () => {
    const content = stepTextToDoc(`A${figure("g1")}`).content?.[0]?.content ?? [];
    expect(figureRunPositions(content)).toEqual([null, expect.objectContaining({ first: true })]);
  });
});
