import { describe, expect, it } from "vitest";

import type { StandardChapter, StandardTestItem } from "./api/standards";
import { isIncompleteTestItem, suggestTestItemId } from "./standards";

function chapter(chapterId: string, itemIds: string[]): StandardChapter {
  return {
    chapter_id: chapterId,
    name: "章節",
    test_items: itemIds.map(testItem),
  };
}

function testItem(testItemId: string): StandardTestItem {
  return {
    test_item_id: testItemId,
    name: "測項",
    targets: ["UAV"],
    purpose: "目的",
    method: "方法",
    criteria: ["條件"],
    criteria_logic: "AND",
  };
}

describe("suggestTestItemId", () => {
  it("章節沒有測項時從 1 開始", () => {
    expect(suggestTestItemId(chapter("6", []))).toBe("6.1");
  });

  it("依章節內最大尾碼遞增", () => {
    expect(suggestTestItemId(chapter("6", ["6.1", "6.10", "6.2"]))).toBe("6.11");
    expect(suggestTestItemId(chapter("8.1", ["8.1.1", "8.1.2"]))).toBe("8.1.3");
  });

  it("忽略不屬於章節前綴的編號", () => {
    expect(suggestTestItemId(chapter("6", ["7.5", "6.1"]))).toBe("6.2");
    expect(suggestTestItemId(chapter("6", ["7.5"]))).toBe("6.1");
  });

  it("章節 ID 為空白時不建議編號", () => {
    expect(suggestTestItemId(chapter(" ", ["1.1"]))).toBe("");
  });
});

describe("isIncompleteTestItem", () => {
  it("必要欄位齊全時視為完成", () => {
    expect(isIncompleteTestItem(testItem("6.1"))).toBe(false);
  });

  it("缺少名稱、適用對象或判定標準時視為未完成", () => {
    expect(isIncompleteTestItem({ ...testItem("6.1"), name: " " })).toBe(true);
    expect(isIncompleteTestItem({ ...testItem("6.1"), targets: [] })).toBe(true);
    expect(isIncompleteTestItem({ ...testItem("6.1"), criteria: [""] })).toBe(true);
  });
});
