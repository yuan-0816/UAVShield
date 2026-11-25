import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const styles = readFileSync(
  resolve(process.cwd(), "src/pages/InspectionWorkbenchPrototype.css"),
  "utf8",
);

function ruleBody(selector: string): string {
  const index = styles.indexOf(`${selector} {`);
  if (index < 0) throw new Error(`找不到 Prototype 樣式 ${selector}`);
  const end = styles.indexOf("}", index);
  return styles.slice(index, end);
}

describe("整合版工作台自適應樣式", () => {
  it("Prototype 固定於可視視窗且不交由整頁捲動", () => {
    const viewport = ruleBody(".inspection-prototype-viewport");

    expect(viewport).toContain("position: fixed");
    expect(viewport).toContain("inset: 0");
    expect(viewport).toContain("overflow: hidden");
  });

  it("專案模式頁首維持單列並讓內容依寬度收合", () => {
    const header = ruleBody(".prototype-app-header");

    expect(header).toContain("grid-template-columns:");
    expect(header).toContain("white-space: nowrap");
  });

  it("寬敞狀態保留測項、畫布、素材三欄且畫布吃滿剩餘高度", () => {
    const workbench = ruleBody(".workbench-layout-a");
    const workspace = ruleBody(".inspection-workspace");

    expect(workbench).toContain("grid-template-columns:");
    expect(workbench).toContain("minmax(0, 1fr)");
    expect(workspace).toContain("height: 100%");
    expect(workspace).not.toContain("100vh -");
  });

  it("畫布工具列固定在畫布內且不使用橫向捲軸", () => {
    const toolbar = ruleBody(".canvas-toolbar");

    expect(toolbar).toContain("position: absolute");
    expect(toolbar).toContain("bottom:");
    expect(toolbar).not.toContain("overflow-x: auto");
  });
});
