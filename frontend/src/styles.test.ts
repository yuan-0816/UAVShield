import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/** 畫布樣式的回歸防護：jsdom 無法呈現真實幾何，這裡直接驗證樣式來源。

  根因四（ui-review-vs-prototype.md 第二節）：情境框不透明白底蓋住 React Flow
  的邊線圖層，框內箭頭全部看不見。框底必須半透明，只保留框線。 */
const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

/** 取出某個選擇器的規則內容；找不到時 fail，避免斷言空字串通過。 */
function ruleBody(selector: string): string {
  const index = styles.indexOf(`${selector} {`);
  if (index < 0) {
    throw new Error(`styles.css 找不到選擇器 ${selector}`);
  }
  const end = styles.indexOf("}", index);
  return styles.slice(index, end);
}

describe("檢測作業畫布樣式", () => {
  it("情境框背景為半透明，框內邊線與箭頭不被蓋住", () => {
    const body = ruleBody(".inspection-canvas-scenario");
    const background = /background:\s*([^;]+);/.exec(body)?.[1] ?? "";

    // 半透明底：rgb/rgba 語法必須帶斜線 alpha（prototype 參考值 56%）。
    expect(background).toMatch(/rgb\([^)]*\/\s*[\d.]+%\s*\)/);
    expect(background).not.toBe("#ffffff");
  });

  it("節點內容固定寬度下以換行避免溢出盒外", () => {
    const body = ruleBody(".inspection-canvas-node");

    // US78：寬度固定、內容自動增高；長字串必须可斷行才不會壓過框線。
    expect(body).toContain("overflow-wrap: anywhere");
  });
});

describe("三欄工作台樣式（票 29）", () => {
  it("工作台為導覽欄、畫布主體、右欄的三欄格線", () => {
    const body = ruleBody(".inspection-workbench");
    const columns = /grid-template-columns:\s*([^;]+);/.exec(body)?.[1] ?? "";

    // 移除括號內容後數欄位數，避免把 minmax(0, 1fr) 誤算成多欄。
    const tokens = columns
      .replace(/\([^)]*\)/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    expect(tokens).toHaveLength(3);
  });

  it("畫布高度隨視窗伸縮，不寫死固定像素", () => {
    const body = ruleBody(".inspection-work-canvas__flow");
    const height = /(?:^|[^-])height:\s*([^;]+);/.exec(body)?.[1]?.trim() ?? "";

    expect(height).toContain("clamp(");
    expect(height).toContain("100vh");
    expect(height).not.toMatch(/^\d+px$/);
  });
});

describe("檢測方式二態滑桿樣式（票 34）", () => {
  it("滑桿以絕對定位拇指依目前狀態移動到對應端", () => {
    const thumb = ruleBody(".inspection-mode-slider__thumb");
    expect(thumb).toContain("position: absolute");

    // 共同檢測被選中時，拇指從左端滑到右端（開關語意以外的滑桿視覺）。
    const jointRule = ruleBody(
      '.inspection-mode-slider:has(.inspection-mode-slider__input[value="joint"]:checked) .inspection-mode-slider__thumb',
    );
    expect(jointRule).toContain("transform");
    expect(jointRule).toContain("translateX");
  });
});

describe("測項列三態狀態標籤樣式（票 34）", () => {
  it("未開始、進行中、已完成各有獨立配色與邊框的標籤視覺", () => {
    const tones = ["not_started", "in_progress", "completed"].map((tone) =>
      ruleBody(`.inspection-test-item__status--${tone}`),
    );

    // 三態底色兩兩相異，不靠同一顆圓點代表全部狀態。
    const backgrounds = tones.map((body) => /background:\s*([^;]+);/.exec(body)?.[1] ?? "");
    expect(new Set(backgrounds).size).toBe(3);

    // 標籤視覺：每態都有自己的邊框，不是裸文字。
    for (const body of tones) {
      expect(body).toContain("border:");
    }
  });
});

describe("工作區寬度樣式（驗收回饋：左右大片空白擠壓編輯區）", () => {
  it("含工作區頁面解除 .app-content 的 880px 窄欄置中", () => {
    const body = ruleBody(".app-content:has(.workspace)");

    // 工作區三欄工作台必須吃滿可用寬度，只保留基本內距。
    expect(body).toContain("max-width: none");
    expect(body).toContain("margin: 0");
  });
});
