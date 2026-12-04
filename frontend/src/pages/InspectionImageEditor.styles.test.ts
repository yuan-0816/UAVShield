import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const styles = readFileSync(resolve(process.cwd(), "src/pages/InspectionImageEditor.css"), "utf8");

function ruleBody(selector: string): string {
  const index = styles.indexOf(`${selector} {`);
  if (index < 0) throw new Error(`找不到編輯器樣式 ${selector}`);
  const end = styles.indexOf("}", index);
  return styles.slice(index, end);
}

describe("圖片編輯器不捲動版面", () => {
  it("根容器固定高度並裁掉溢出，Modal 本身也不捲動", () => {
    const root = ruleBody(".image-editor");
    expect(root).toContain("height: 100%");
    expect(root).toContain("min-height: 0");
    expect(root).toContain("overflow: hidden");

    const modal = ruleBody(".image-editor-modal");
    expect(modal).toContain("overflow: hidden");
  });

  it("脈絡列固定 52px，切換模式不會改變舞台高度", () => {
    const context = ruleBody(".image-editor-contextbar");
    expect(context).toContain("flex: 0 0 52px");
    expect(context).toContain("min-height: 52px");
    expect(context).toContain("max-height: 52px");
    expect(context).toContain("overflow: hidden");
  });

  it("舞台吃掉剩餘空間並以等比置中縮放，不會自己長高", () => {
    const wrap = ruleBody(".image-editor-stage-wrap");
    expect(wrap).toContain("flex: 1 1 auto");
    expect(wrap).toContain("min-height: 0");
    expect(wrap).toContain("overflow: hidden");

    const stage = ruleBody(".image-editor-stage");
    expect(stage).toContain("width: 100%");
    expect(stage).toContain("height: 100%");
  });
});
