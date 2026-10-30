import { describe, expect, it } from "vitest";

import type { StandardDocument } from "./api/standards";
import { buildErrata, errataDraftOf } from "./errata";

function document(): StandardDocument {
  return {
    standard_version_id: "00000000-0000-0000-0000-000000000001",
    standard_id: "uav-security",
    name: "無人機資安",
    version: "1.0",
    release_date: "2026-01-15",
    doc_moda_no: "數位韌性字第1155000517號",
    doc_motc_no: "交航字第11500099111號",
    status: "active",
    structure_locked: true,
    locked_at: "2026-03-01T00:00:00+08:00",
    last_corrected_at: null,
    chapters: [
      {
        chapter_id: "6",
        name: "無人機系統",
        test_items: [
          {
            test_item_id: "6.1.1",
            name: "檢查項目",
            targets: ["UAV"],
            purpose: "目的",
            method: "方法",
            criteria: ["條件一", "條件二"],
            criteria_logic: "AND",
          },
        ],
      },
    ],
  };
}

describe("buildErrata", () => {
  it("文字整理後沒有差異時不產生修補資料", () => {
    const source = document();
    const draft = errataDraftOf(source);
    draft.name = "  無人機資安  ";
    draft.chapters[0]!.name = " 無人機系統 ";
    draft.chapters[0]!.test_items[0]!.purpose = "目的\n";
    draft.chapters[0]!.test_items[0]!.criteria[0] = " 條件一 ";

    expect(buildErrata(source, draft)).toEqual({
      payload: { chapters: [] },
      changes: [],
      blankPaths: [],
    });
  });

  it("只送出有變更的文字並保留章節與測項識別碼", () => {
    const source = document();
    const draft = errataDraftOf(source);
    draft.name = "無人機  資安規範";
    draft.chapters[0]!.name = "無人機系統 修正";
    const item = draft.chapters[0]!.test_items[0]!;
    item.purpose = "  修正後目的  ";
    item.criteria[1] = "修正後條件二";

    const build = buildErrata(source, draft);

    expect(build.payload).toEqual({
      name: { old: "無人機資安", new: "無人機 資安規範" },
      chapters: [
        {
          chapter_id: "6",
          name: { old: "無人機系統", new: "無人機系統 修正" },
          test_items: [
            {
              test_item_id: "6.1.1",
              purpose: { old: "目的", new: "修正後目的" },
              criteria: [{ index: 1, old: "條件二", new: "修正後條件二" }],
            },
          ],
        },
      ],
    });
    expect(build.changes.map((change) => change.path)).toEqual([
      "name",
      "chapters.0.name",
      "chapters.0.test_items.0.purpose",
      "chapters.0.test_items.0.criteria.1",
    ]);
    expect(build.blankPaths).toEqual([]);
  });

  it("多行文字只去除前後空白並保留換行", () => {
    const source = document();
    const draft = errataDraftOf(source);
    draft.chapters[0]!.test_items[0]!.method = "  新方法\n第二行  ";

    const build = buildErrata(source, draft);

    expect(build.changes).toEqual([
      {
        path: "chapters.0.test_items.0.method",
        chapterIndex: 0,
        itemIndex: 0,
        field: "method",
        criterionIndex: null,
        oldValue: "方法",
        newValue: "新方法\n第二行",
      },
    ]);
  });

  it("整理後為空白的文字列入 blankPaths", () => {
    const source = document();
    const draft = errataDraftOf(source);
    draft.name = "   ";
    draft.chapters[0]!.test_items[0]!.criteria[0] = "  ";

    const build = buildErrata(source, draft);

    expect(build.blankPaths).toEqual(["name", "chapters.0.test_items.0.criteria.0"]);
    expect(build.payload.name).toEqual({ old: "無人機資安", new: "" });
    expect(build.payload.chapters[0]?.test_items[0]?.criteria).toEqual([
      { index: 0, old: "條件一", new: "" },
    ]);
  });
});
