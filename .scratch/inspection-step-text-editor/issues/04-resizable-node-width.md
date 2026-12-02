# 04: 節點寬度可調與保存

**What to build:** 操作、結果與共用步驟節點可以用右下角拖曳調整寬度，範圍 200 到 480；寬度會存進專案，重新開啟仍保留。節點高度永遠隨內容自動增長，不再有內部捲動。自動排列與情境框尺寸計算使用節點實際寬度。判定節點維持固定寬度。

**Blocked by:** None (can start immediately)；依使用者決定，實際執行順序排在票 01、02、03 之後。

**Touches:** 後端節點模型與驗證、API 型別、畫布節點尺寸、自動排列整合、e2e

**Status:** resolved

- [x] 操作、結果與共用步驟節點顯示右下角拖曳點，拖曳時寬度即時改變並顯示目前寬度。
- [x] 寬度下限 200、上限 480，拖曳不會超出範圍。
- [x] 調整後的寬度保存到專案，重新開啟或切換測項後仍保留。
- [x] 未設定寬度的節點沿用該節點種類的既有預設寬度。
- [x] 後端拒絕超出範圍或非數字的寬度，既有專案資料仍可載入。
- [x] 節點高度持續隨內容自動增長，編輯長文字時不出現內部捲動。
- [x] 自動排列與情境框尺寸使用節點實際寬度；變寬後文字重排，不與相鄰節點重疊。
- [x] 判定節點不提供寬度拖曳，維持固定寬度。
- [x] 後端驗證、API 型別、純版面與瀏覽器流程都有對應測試；先看到紅燈再實作。

## Red-first evidence

2026-12-02，實作前先寫測試並確認失敗：

- 後端：`uv run --project backend pytest backend/tests/test_inspection_work_canvas.py -k "node_width" -q`
  - 4 個新測試全部失敗（4 failed）。
  - `width` 目前不是模型欄位：儲存 `width: 320` 後回應沒有 `width`；超出範圍的 199／481、判定節點寬度 360 與非數字 `"wide"` 都仍回應 200，未被拒絕。
  - 失敗片段：`assert response.status_code == 422` → `assert 200 == 422`；
    `body["common_steps"][0]["width"]` 取不到值。
- 前端純版面與元件：
  `cd frontend; npx vitest run src/pages/inspectionCanvasLayout.test.ts src/pages/inspectionCanvasAutoLayout.test.ts src/pages/ProjectInspectionWorkNodeWidth.test.tsx`
  - 3 個測試檔失敗，11 failed / 42 passed。
  - `inspectionCanvasLayout.test.ts`：`nodeWidth` 尚未匯出。
  - `inspectionCanvasAutoLayout.test.ts`：儲存寬度 460 的節點仍以預設 200 排列，後續層沒有被推開。
  - `ProjectInspectionWorkNodeWidth.test.tsx`：找不到 `resize-op-1` 拖曳點；節點樣式寬度仍是 200 而不是儲存的 320。
- 瀏覽器流程：
  `cd frontend; $env:PLAYWRIGHT_PORT="8135"; npx playwright test e2e/formal-inspection-tracer.spec.ts -g "節點拖曳右下角調整寬度"`
  - 1 failed。
  - `expect(locator).toHaveCount(expected) failed`：
    `.inspection-canvas-node__resizer` Expected 1, Received 0。

## Exclusions

- 不改節點高度為可保存欄位。
- 不改判定節點寬度。
- 不改自動排列演算法本身。
- 不改情境框的最小尺寸與成長規則。

## Comments

2026-12-02：依 `inspection-step-text-editor` spec 建立。使用者指定此票最後執行。

## Result

### 變更

- 後端：`InspectionCanvasNode` 新增可選 `width`（嚴格整數）。缺省為 `None`，代表沿用該節點種類的預設寬度；判定節點帶寬度會被拒絕。
- 後端驗證：`validate_canvas` 檢查共用步驟與情境節點的寬度，只允許 200 到 480；錯誤欄位路徑為 `<node>.width`，訊息鍵為 `errors.inspectionWork.nodeWidthOutOfRange`、`errors.inspectionWork.nodeWidthNotAllowed`。節點簽章納入寬度，調整寬度會算結構變更。
- API：重新產生 `frontend/src/api/generated.ts`，`InspectionCanvasNode.width` 為 `number | null`。
- 前端版面：新增 `NODE_WIDTH_MIN`、`NODE_WIDTH_MAX`、`clampNodeWidth`、`nodeWidth`；`nodeSize` 與 `defaultNodePosition` 使用節點實際寬度。共用步驟列、情境預設位置、情境框尺寸與自動排列都依實際寬度配置。
- 畫布：操作、結果與共用步驟節點加入右下角 `NodeResizeControl`，只允許水平拖曳，範圍 200 到 480；拖曳中即時更新寬度並顯示目前寬度，放開後透過既有單一命令與自動儲存路徑提交。判定節點沒有拖曳點。
- 頁面：`ProjectInspectionWorkTab` 新增 `resizeNode`，一次放開只記錄一個復原項目並排入一次快照。
- 測試：新增後端寬度驗證測試、純版面與自動排列測試、元件測試、Playwright 拖曳流程；更新既有版面／自動排列／e2e 假設以容納可變寬度。

### 驗證指令與結果

- `uv run --project backend pytest backend/tests/test_inspection_work_canvas.py backend/tests/test_inspection_work_nodes.py backend/tests/test_inspection_work_scenario_lifecycle.py backend/tests/test_inspection_work_copy.py backend/tests/test_inspection_work_completion.py backend/tests/test_inspection_work_flow_problems.py -q`
  - 117 passed。
- `cd frontend; npx vitest run src/pages/inspectionCanvasLayout.test.ts`：40 passed。
- `cd frontend; npx vitest run src/pages/inspectionCanvasAutoLayout.test.ts`：9 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkNodeWidth.test.tsx`：4 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx`：52 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkDecision.test.tsx`：8 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkTextInput.test.tsx`：10 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx`：8 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`：20 passed。
- `cd frontend; npx tsc --noEmit`：通過（無輸出）。
- `pnpm build`：通過（僅既有 chunk 大小警告）。
- `pnpm lint`：後端 ruff、前端 eslint 與 prettier 全部通過。
- `cd frontend; $env:PLAYWRIGHT_PORT="8135"; npx playwright test e2e/formal-inspection-tracer.spec.ts -g "節點拖曳右下角調整寬度|自適應畫布互動|自動排列後同層頂端對齊"`
  - 3 passed（新寬度流程、既有自適應畫布、既有自動排列）。
- 依測試規範，未一次執行完整 Vitest 套件；只逐檔執行受影響測試。

### 已知限制

- 元件測試以替身驅動 resize 回呼，因為 jsdom 沒有真實指標幾何；實際拖曳、寬度上下限與保存由 Playwright 覆蓋。
- 寬度顯示只在拖曳期間出現，沒有額外的數值輸入框。
- 後端對判定節點帶 `width` 採拒絕而非忽略，確保資料契約一致。
- 未設定寬度的節點不寫入寬度值（API 回傳 `null`），沿用預設寬度。
- Playwright 只執行 Chromium 的受影響案例，未跑完整 e2e 檔案。

2026-12-03：整合驗證通過（typecheck、後端 pytest、前端完整 Vitest、build、E2E 44 passed），標為 resolved。
