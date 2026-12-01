# 23: 自動排列同層頂端對齊且不重疊

**What to build:** 自動排列後，同一層的所有節點頂端對齊；垂直位置以實際量測高度（含圖組、欄位與選項列）加固定間距計算，確保判斷節點後的操作、通過、不通過與不適用節點不重疊，判斷選項順序不變。

**Blocked by:** None

**Status:** resolved

- [x] 自動排列使用節點實際量測高度，不再只用固定估算常數。
- [x] 同一層節點頂端對齊同一 y；不同高度不造成交錯或重疊。
- [x] 判斷節點後的操作、通過、不通過、不適用節點依選項順序垂直排列，任兩節點 bounding box 不重疊。
- [x] 層與層之間維持固定水平間距，流程仍由左至右。
- [x] 無法從入口到達的節點仍另列於流程下方，不與主要流程重疊。
- [x] 排列只改位置，不改資料、選項順序或連線；viewport transform 不變。
- [x] 純版面測試以不同實際高度驗證頂端對齊、間距與不重疊；瀏覽器流程比較排列前後 bounding box 與選項順序，並先看到紅燈。
- [x] 記錄目前重疊與判斷節點跑到最上方的實際根因。

## Exclusions

- 不改動自動排列的流程語意或情境順序。
- 不改動節點尺寸估算以外的資料。
- 不改動縮放、顯示全部或手動拖曳。

## Root cause

1. `inspectionCanvasAutoLayout.ts` 只用 `nodeSize(kind, optionCount)` 固定估算建立 ELK 節點尺寸，從未帶入 `figureBlockHeight`，`layoutWorkStructure` 也沒有接收 React Flow 的量測尺寸。圖組、換行文字與選項列讓實際高度大於估算，ELK 仍以 132／140 等常數留 48 間距，實際節點便互相覆蓋（兩個選項後的操作節點重疊）。
2. ELK layered 的節點垂直位置由邊對齊（Brandes-Köpf）決定，不是把每一層對齊同一頂端。以入口 132、判斷 168、通過／未通過 140 的同一份圖實測，ELK 原始座標為入口 y=74、判斷 y=12、通過 y=27、未通過 y=215；取 minY 正規化後判斷節點被抬到內容最上方，入口低 62、通過結果低 15，正是回報的「判斷節點跑到最上方、節點頂端高度不一」。
3. 同層兩個選項分支的 y 也由邊對齊決定（通過 y=27、未通過 y=215）。一旦實際高度大於估算，第二條分支就會壓到第一條；只調整估算常數無法同時修好頂端對齊與重疊。

## Red-first evidence

指令：`cd frontend; npx vitest run src/pages/inspectionCanvasAutoLayout.test.ts`（修正前）

```text
Test Files  1 failed (1)
     Tests  3 failed | 5 passed (8)
AssertionError: expected 126 to be 64
AssertionError: expected -180 to be 48
AssertionError: expected 244 to be greater than or equal to 392
```

三個失敗分別是：某一層最上方節點不在 `SCENARIO_CONTENT_TOP`、同層兩節點的垂直間距不是 `CANVAS_LAYOUT.nodeGap`、孤立節點沒有落在主要流程底部加間距之下。

指令：`cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "同層頂端對齊"`（修正前）

```text
Error: expect(received).toBeLessThanOrEqual(expected)
Expected: <= 2
Received:    30.208831787109375
  at e2e/formal-inspection-tracer.spec.ts:1523:54
1 failed
```

失敗的是「入口與判斷節點頂端相同」的 bounding box 斷言：修正前判斷節點比入口高約 30px，直接重現回報的排列結果。

## Result

- `inspectionCanvasAutoLayout.ts`：新增 `AutoLayoutOptions.nodeSizes`；節點尺寸優先用 React Flow 量測值，沒有量測時才用 `nodeSize(kind, optionCount, figureBlockHeight(node))`。ELK 只用來決定分層與層內順序；垂直位置改由本模組重算：每層都從同一個內容起點開始，層內依 ELK 的由上到下順序、實際高度與 `CANVAS_LAYOUT.nodeGap` 往下堆疊，因此同層不重疊、流程頂端成一直線。無法從入口到達的節點仍以量測寬高另列在主要流程下方。
- `InspectionWorkCanvas.tsx`：`onAutoLayout` 介面多帶 `nodeSizes`，由 `measuredSizes`（React Flow dimension change 回報）提供。
- `ProjectInspectionWorkTab.tsx`：`applyAutoLayout` 接受並轉交量測尺寸給 `layoutWorkStructure`；只改位置、仍走原本單次命令與單次存檔路徑。
- `inspectionCanvasAutoLayout.test.ts`：新增三項純版面測試，以入口 132、判斷 300、第一分支 360、第二分支 132、結果 160 等不同實際高度斷言每層頂端為 `SCENARIO_CONTENT_TOP`、層內間距為 `nodeGap`、選項順序不變、任兩節點不重疊、層間水平間距為 `columnGap`，以及孤立節點落在流程下方。
- `formal-inspection-tracer.spec.ts`：新增瀏覽器流程，建立入口、判斷、通過／未通過結果後按「自動排列全部」，比較排列前後 bounding box，斷言入口／判斷／第一條分支頂端相同、通過在未通過之上、垂直間距至少 48 個畫布單位、四節點任兩不重疊、選項順序不變、viewport transform 不變。

驗證結果：

- `npx vitest run src/pages/inspectionCanvasAutoLayout.test.ts`：1 file，8 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx`：首次執行因本機負載出現 5 個超時類失敗，同檔連續重跑兩次皆為 1 file、52 tests passed（符合 `.scratch/test-infra-flake/issues/01-vitest-full-suite-timeout.md` 記載的環境浮動）。
- `npx vitest run src/pages/ProjectInspectionWorkTab.test.tsx --testTimeout=20000`：1 file，16 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`：1 file，14 tests passed。
- `npx tsc --noEmit`：無錯誤。
- `pnpm build`：通過（僅既有 chunk 大小警告）。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "同層頂端對齊|自適應畫布互動"`：2 passed。

已知限制：

- 層內順序仍沿用 ELK 以連線對齊算出的 y 次序；一般判斷分支會保持選項順序，但若未來出現大量交叉連線的圖，未直接相連的同層節點可能被 ELK 排在非預期位置。
- 孤立節點仍排在單一橫列；數量很多或節點很寬時可能超出情境框寬度，這是既有行為，本次未改。
- 量測尺寸來自 React Flow 的 dimension change；節點高度在同一輪剛改變、尚未回報量測前執行排列時，會暫時使用上一次量測值或估算值。
- 瀏覽器流程只涵蓋一個情境與一個判斷（無圖組）；不同實際高度的重疊防護由純版面測試涵蓋。

## Comments

2026-12-01：由使用者回報排列後判斷節點跑到最上方、節點頂端高度不一、兩個選項後的操作節點重疊建立。
