# 05: 流程問題浮層

**What to build:** 「流程問題」從右側面板的固定區塊改成工具列上的圖示按鈕加 popover，行為與圖例一致：預設收起，點擊或鍵盤開啟；清單項目可點擊定位到問題節點並收起浮層；完成檢測被流程問題擋下時自動展開；沒有問題時顯示零與空狀態。右側面板移除原本的流程問題區塊，不再把工具區往下推。

**Blocked by:** None (can start immediately)

**Touches:** 工具列、作業頁面側欄、樣式、瀏覽器流程

**Status:** resolved

- [x] 流程問題以工具列圖示按鈕呈現，按鈕同時顯示問題數量。
- [x] 點擊或鍵盤開啟 popover，再次點擊、Esc 或點擊外部會收起。
- [x] 浮層列出目前問題；點擊項目會定位到對應節點並收起浮層。
- [x] 完成檢測被流程問題擋下時自動展開浮層，並保留原有阻擋行為。
- [x] 沒有問題時按鈕顯示 0，展開後顯示「目前沒有流程問題」。
- [x] 清單過長時在浮層內捲動，高度不超過畫布高度的六成。
- [x] 右側面板不再出現流程問題區塊，工具區不再被它往下推。
- [x] 在支援的視窗寬度下，浮層不與工具列、左右面板或頁首訊息重疊。
- [x] 有 i18n 無障礙名稱與展開狀態；先寫失敗測試並在票券記錄指令與輸出，再實作。

## Exclusions

- 不改流程問題的計算規則與完成檢測閘門。
- 不改問題清單的內容與排序。
- 不改圖例 popover 的行為。

## Comments

2026-12-02：依 `inspection-step-text-editor` spec 建立。

## Red-first evidence

工作目錄：`frontend/`

1. `pnpm vitest run src/pages/ProjectInspectionWorkFlowProblems.test.tsx`

```
Test Files  1 failed (1)
Tests       6 failed | 2 passed (8)
```

失敗原因：`Unable to find role="dialog" and name "流程問題"`，以及
`expect(element).toHaveAttribute("aria-haspopup", "dialog")`（按鈕仍只在右欄
展開清單，沒有浮層）。

2. `pnpm vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`

```
Test Files  1 failed (1)
Tests       2 failed | 18 passed (20)
```

失敗原因：完成檢測被擋下後找不到 `role="dialog"` 的流程問題浮層；沒有問題時
也找不到空狀態浮層。

3. `pnpm vitest run src/pages/ProjectInspectionWorkSidePanel.test.tsx`

```
Test Files  1 failed (1)
Tests       1 failed | 3 passed (4)
```

失敗原因：`Unable to find role="dialog" and name "流程問題"`，右欄仍渲染
流程問題區塊。

4. `$env:PLAYWRIGHT_PORT='8132'; npx playwright test e2e/project-workspace-layout.spec.ts`

```
1 failed
1 passed (1.4m)
```

失敗原因：

```
Error: expect(locator).toHaveAttribute(expected) failed
> 552 | await expect(flowButton).toHaveAttribute("aria-haspopup", "dialog");
```

## Result

實作內容：

- `InspectionCanvasToolbar.tsx`：流程問題改成和圖例相同的 32×32 圖示按鈕加
  Ant Design `Popover`。按鈕保留數量 badge、i18n `aria-label`、hover/focus
  tooltip、`aria-expanded` 與 `aria-haspopup="dialog"`；第二次點擊、Esc、
  點擊外部都收起。完成檢測被擋下時由頁面的 `flowProblemsExpanded` 自動開啟。
- 新增 `InspectionFlowProblemsContent.tsx`（由 `InspectionFlowProblemList.tsx`
  改名），內容改為浮層內的 `role="dialog"`，保留原本訊息、情境脈絡與點擊定位。
  點擊項目後先定位再收起浮層。
- `InspectionWorkCanvas.tsx`、`ProjectInspectionWorkTab.tsx`：把結構、問題清單
  與 `onLocateFlowProblem` 接到工具列；右側 `aside.material-panel` 不再 portal
  流程問題區塊，工具區成為右欄第一個區塊。
- 浮層清單以工具列量測 `.inspection-work-canvas` 高度，內聯限制為畫布高度的
  六成並在浮層內捲動；CSS 另提供 `60vh` 後備值。浮層沿用圖例的
  `placement="topRight"` 與工具列內定位，維持不覆蓋工具列、頁首與左右面板。
- 流程問題計算、排序與完成閘門未改動；i18n 沿用既有 `inspectionWork.flow.*`。

驗證指令與結果（`frontend/`）：

- `pnpm vitest run src/pages/ProjectInspectionWorkFlowProblems.test.tsx`：8 passed。
- `pnpm vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`：20 passed。
- `pnpm vitest run src/pages/ProjectInspectionWorkSidePanel.test.tsx`：4 passed。
- `pnpm vitest run src/pages/ProjectInspectionWorkCompletion.test.tsx`：4 passed。
- `pnpm vitest run src/styles.test.ts`：16 passed。
- `pnpm vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx`：52 passed。
- `npx tsc --noEmit`：通過。
- `pnpm build`：通過（僅既有的 chunk 大小警告）。
- `$env:PLAYWRIGHT_PORT='8132'; npx playwright test e2e/project-workspace-layout.spec.ts`：
  2 passed。
- `$env:PLAYWRIGHT_PORT='8132'; npx playwright test e2e/formal-inspection-tracer.spec.ts`：
  8 passed。

已知限制：

- jsdom 不會執行 Ant Design 的收合動畫結束事件，關閉後浮層 DOM 可能暫留；
  元件測試以 `aria-expanded="false"` 作為收起依據，實際瀏覽器由
  `destroyOnHidden` 移除，e2e 已驗證。
- 長清單的六成高度上限以單元測試驗證量測與內聯 `max-height`，並以 CSS
  `overflow-y: auto` 捲動；沒有另外建立含大量流程問題的瀏覽器資料夾具。

2026-12-03：整合驗證通過（typecheck、後端 pytest、前端完整 Vitest、build、E2E 44 passed），標為 resolved。
