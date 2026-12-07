import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/** 畫布樣式的回歸防護：jsdom 無法呈現真實幾何，這裡直接驗證樣式來源。

  根因四（ui-review-vs-prototype.md 第二節）：情境框不透明白底蓋住 React Flow
  的邊線圖層，框內箭頭全部看不見。框底必須半透明，只保留框線。 */
const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

/** 樣式檔會被 prettier 依長度換行；壓成單行空白後再比對選擇器，
  讓合約測試只在意宣告內容，不被排版換行影響。 */
const flatStyles = styles.replace(/\s+/g, " ");

/** 取出某個選擇器的規則內容；找不到時 fail，避免斷言空字串通過。 */
function ruleBody(selector: string): string {
  const needle = `${selector.replace(/\s+/g, " ")} {`;
  const index = flatStyles.indexOf(needle);
  if (index < 0) {
    throw new Error(`styles.css 找不到選擇器 ${selector}`);
  }
  const end = flatStyles.indexOf("}", index);
  return flatStyles.slice(index, end);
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

  it("選取只保留藍色外框線，未選取節點與有效路徑都沒有藍色提示（US76、票 11）", () => {
    // React Flow 只為內建節點型別提供 .selected 樣式；自訂型別少了這條
    // 規則時，點擊雖然有選取狀態，畫面卻完全沒有回饋。選取只用藍色外框
    // 線表達，不加白色分離環、光暈或陰影。
    const body = ruleBody(".react-flow__node.selectable.selected .inspection-canvas-node");

    expect(body).toContain("outline: 3px solid var(--canvas-selection)");
    expect(body).toContain("outline-offset: 3px");
    expect(body).not.toContain("box-shadow");
    expect(body).not.toContain("border-color");
    expect(ruleBody(".app-shell--project")).toContain("--canvas-selection: #0b57d0");

    // 未選取節點外框維持中性灰；有效路徑不得再改外框顏色或加內縮藍條。
    expect(ruleBody(".inspection-canvas-node")).toContain("border: 1px solid #d0d7de");
    expect(styles).not.toContain(".react-flow__node.inspection-path--active");
    expect(styles).not.toContain("inset 3px 0 var(--inspection-path-active)");
    expect(styles).not.toContain("0 0 0 3px #ffffff");
    expect(styles).not.toContain("0 0 0 8px rgb(11 87 208 / 20%)");
    expect(styles).not.toContain("0 10px 24px rgb(11 87 208 / 24%)");

    // 錯誤、待選與未啟用狀態仍各自保留語意。錯誤規則使用雙類別，避免被
    // 後段同權重的中性外框覆蓋，紅色虛線必須實際生效。
    expect(ruleBody(".inspection-canvas-node.inspection-canvas-node--error")).toContain(
      "border-color: var(--inspection-path-error)",
    );
    expect(
      ruleBody(".react-flow__node.inspection-path--pending .inspection-canvas-node"),
    ).toContain("border-style: dashed");
    expect(ruleBody(".react-flow__node.inspection-path--inactive")).toContain("opacity: 0.45");

    // 有效路徑仍由連線與圖例辨識，連線樣式不因節點提示移除而改變。
    expect(ruleBody(".react-flow__edge.inspection-path--active .react-flow__edge-path")).toContain(
      "stroke: var(--inspection-path-active)",
    );
  });

  it("情境錯誤外框以雙類別提高權重，不被後段中性外框覆蓋", () => {
    // 後段 Prototype 的 `.inspection-canvas-scenario` 規則會重設 border，
    // 錯誤樣式若只寫單一類別就會被同權重規則蓋掉。比照節點錯誤規則使用雙類別。
    const error = ruleBody(".inspection-canvas-scenario.inspection-canvas-scenario--error");
    expect(error).toContain("border-color: var(--inspection-path-error)");
    expect(error).toContain("border-style: dashed");
    expect(flatStyles).not.toMatch(/(?:^|\})\s*\.inspection-canvas-scenario--error\s*\{/);
  });

  it("情境框空白表面讓指標事件穿透，只有互動區重新接住事件（票 09、票 14）", () => {
    // 情境框是 React Flow 節點，外層預設 pointer-events: all；若框面也接住
    // 事件，框內空白拖曳就不會形成框選。框面與節點外層都必須讓事件穿透。
    expect(ruleBody(".inspection-canvas-scenario")).toContain("pointer-events: none");

    // 票 14：拖曳握把已移除，改由標題列右側的上下移圖示按鈕接住事件。
    for (const selector of [
      ".inspection-canvas-scenario__header",
      ".inspection-canvas-scenario__more",
      ".inspection-canvas-scenario__order-button",
      ".inspection-canvas-scenario__error",
      ".inspection-canvas-scenario__add",
    ]) {
      expect(ruleBody(selector)).toContain("pointer-events: auto");
    }
    expect(flatStyles).not.toContain(".inspection-canvas-scenario__grip");

    // 票 14：緊湊的 32×32 點擊區，不撐高標題列。
    const orderButton = ruleBody(".inspection-canvas-scenario__order-button");
    expect(orderButton).toContain("width: 32px");
    expect(orderButton).toContain("height: 32px");
  });
});

describe("節點種類與結果狀態色調（票 04）", () => {
  const tones = [
    ["operation", "--inspection-node-tone-operation", "#f6f8fa"],
    ["decision", "--inspection-node-tone-decision", "#e8f1fd"],
    ["result-pass", "--inspection-node-tone-result-pass", "#e6f4ea"],
    ["result-fail", "--inspection-node-tone-result-fail", "#ffebe9"],
    ["result-not-applicable", "--inspection-node-tone-result-not-applicable", "#eef2f3"],
  ] as const;

  it("實際色值集中在樣式變數，並由種類類別套用到卡片底色", () => {
    const root = ruleBody(":root");

    for (const [tone, variable, color] of tones) {
      expect(root).toContain(`${variable}: ${color}`);
      const body = ruleBody(`.inspection-canvas-node--tone-${tone}`);
      expect(body).toContain(`background: var(${variable})`);
    }
  });

  it("色調只改卡片底色，不加左側色條、不改文字顏色或中性灰邊框", () => {
    for (const [tone] of tones) {
      const body = ruleBody(`.inspection-canvas-node--tone-${tone}`);
      expect(body).not.toContain("border");
      expect(body).not.toContain("color:");
      expect(body).not.toContain("box-shadow");
      expect(body).not.toContain("::before");
    }

    expect(ruleBody(".inspection-canvas-node")).toContain("border: 1px solid #d0d7de");
    expect(ruleBody(".inspection-canvas-node__label")).toContain("color: #1f2328");
  });

  it("錯誤紅色虛線框與選取藍色外框仍優先於色調", () => {
    expect(ruleBody(".inspection-canvas-node.inspection-canvas-node--error")).toContain(
      "border-color: var(--inspection-path-error)",
    );
    expect(ruleBody(".inspection-canvas-node.inspection-canvas-node--error")).toContain(
      "border-style: dashed",
    );
    expect(ruleBody(".react-flow__node.selectable.selected .inspection-canvas-node")).toContain(
      "outline: 3px solid var(--canvas-selection)",
    );
  });
});

describe("三欄工作台樣式（票 29、票 35）", () => {
  it("工作台為導覽欄、畫布主體、右欄的三欄格線", () => {
    const body = ruleBody(".workbench-layout-a");
    const columns = /grid-template-columns:\s*([^;]+);/.exec(body)?.[1] ?? "";

    // 移除括號內容後數欄位數，避免把 minmax(0, 1fr) 誤算成多欄。
    const tokens = columns
      .replace(/\([^)]*\)/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    expect(tokens).toHaveLength(3);
  });

  it("工作台填滿頁首以下的視窗且本身不捲動", () => {
    const body = ruleBody(".inspection-workbench");

    expect(body).toContain("flex-direction: column");
    expect(body).toContain("height: 100%");
    expect(body).toContain("overflow: hidden");
  });

  it("畫布高度由容器伸縮，不寫死固定像素", () => {
    const body = ruleBody(".inspection-work-canvas__flow");

    expect(body).toContain("flex: 1 1 auto");
    expect(body).not.toMatch(/height:\s*\d+px/);
  });
});

describe("畫布角落切換鈕與浮動工具列（票 35）", () => {
  it("切換鈕固定在畫布可視區角落且位在覆蓋面板之上", () => {
    const body = ruleBody(".canvas-panel-toggle");
    expect(body).toContain("position: absolute");
    expect(body).toContain("top: 8px");

    // 覆蓋面板 z-index 為 30（素材）與 31（測項導覽），按鈕必須更高。
    const z = /z-index:\s*(\d+);/.exec(body)?.[1];
    expect(Number(z)).toBeGreaterThan(31);
    expect(ruleBody(".canvas-panel-toggle--start")).toContain("left: 8px");
    expect(ruleBody(".canvas-panel-toggle--end")).toContain("right: 8px");
  });

  it("工具列浮在畫布底部中央，群組可換成第二列且不出現水平捲軸", () => {
    const body = ruleBody(".inspection-canvas-toolbar");

    expect(body).toContain("position: absolute");
    expect(body).toContain("bottom: 16px");
    expect(body).toContain("left: 50%");
    expect(body).not.toContain("overflow-x");
    expect(ruleBody(".inspection-canvas-toolbar__row")).toContain("flex-wrap: wrap");
    expect(ruleBody(".inspection-canvas-toolbar__group")).toContain("flex-wrap: nowrap");
  });

  it("工具列不依寬度隱藏命令、不使用「更多」，圖示按鈕為 32px 點擊區", () => {
    expect(styles).not.toContain(".canvas-toolbar-more");
    expect(styles).not.toContain(".toolbar-secondary");
    expect(styles).not.toContain("@container (max-width: 980px)");

    const icon = ruleBody(
      ".inspection-canvas-toolbar__group .inspection-canvas-toolbar__icon.ant-btn",
    );
    expect(icon).toContain("width: 32px");
    expect(icon).toContain("height: 32px");
    expect(icon).toContain("padding: 0");
  });
});

describe("專案模式單列頁首與捲軸鎖定（票 35）", () => {
  it("專案模式鎖定頁面高度，document 不產生捲軸", () => {
    const shell = ruleBody(".app-shell--project");

    expect(shell).toContain("height: 100vh");
    expect(shell).toContain("overflow: hidden");
    expect(styles).toContain("body:has(.app-shell--project)");
  });

  it("專案頁首為單列格線並整合入口、狀態與低頻操作", () => {
    const header = ruleBody(".app-header--project");

    expect(header).toContain("display: grid");
    expect(header).toContain("grid-template-columns");
    expect(header).toContain("height: 58px");
    expect(styles).toContain('[data-project-slot="nav"]');
    expect(styles).toContain('[data-project-slot="actions"]');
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

describe("素材清單列樣式（票 02）", () => {
  it("清單列吃滿面板寬度，名稱與描述區塊可延伸不被操作區擠壓", () => {
    const row = ruleBody(".inspection-material-row");
    expect(row).toContain("width: 100%");
    expect(row).toContain("min-width: 0");
    expect(row).toContain("grid-template-columns: 44px minmax(0, 1fr)");
    expect(ruleBody(".inspection-material-row__body")).toContain("min-width: 0");
    expect(ruleBody(".inspection-material-row__footer")).toContain("grid-column: 2");
  });

  it("描述最多顯示兩行並截斷", () => {
    const description = ruleBody(".inspection-material-row__description");
    expect(description).toContain("display: -webkit-box");
    expect(description).toContain("-webkit-line-clamp: 2");
    expect(description).toContain("overflow: hidden");
  });

  it("分類欄固定在左側，清單欄使用剩餘寬度", () => {
    const layout = ruleBody(".inspection-materials");
    expect(layout).toContain("grid-template-columns:");
    expect(layout).toContain("minmax(0, 1fr)");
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
