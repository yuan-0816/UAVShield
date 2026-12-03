# 01: 節點預設寬度 350 與判定節點可調寬

**What to build:** 新節點的預設寬度改為 350px，操作、結果、共用步驟與判定節點一致；判定節點也出現寬度拖曳，範圍維持 200 到 480。沒有儲存寬度的既有節點使用 350px。

**Blocked by:** None (can start immediately)

**Touches:** 節點尺寸常數、判定節點外觀、後端寬度驗證、API 型別、畫布與版面測試、瀏覽器流程

**Status:** resolved

- [ ] 沒有儲存寬度的操作、結果、共用步驟與判定節點都以 350px 呈現。
- [ ] 判定節點顯示寬度拖曳，拖曳範圍 200 到 480。
- [ ] 判定節點調整後的寬度保存到專案，重新開啟後保留。
- [ ] 後端接受判定節點 200 到 480 的寬度，超出範圍仍拒絕；既有資料仍可載入。
- [ ] 判定節點變寬後，問題與選項文字正確重排，自動排列與情境框使用實際寬度。
- [ ] 既有的操作、結果與共用步驟寬度行為不變。
- [ ] 後端驗證、版面常數、元件與瀏覽器測試都有涵蓋；先看到紅燈再實作並記錄指令與輸出。

## Red-first evidence

2026-12-03，實作前先跑新增／改寫的測試：

1. 後端寬度驗證
   - 指令：`uv run --project backend pytest backend/tests/test_inspection_work_canvas.py -q -k "width"`
   - 結果：`2 failed, 2 passed`
   - 失敗輸出：
     - `test_decision_node_width_round_trips_inside_bounds`：`assert 422 == 200`，回應 `message_key=errors.inspectionWork.nodeWidthNotAllowed`, `field_path=scenarios.0.nodes.1.width`。
     - `test_decision_node_width_outside_bounds_is_rejected`：`assert 'errors.inspectionWork.nodeWidthNotAllowed' == 'errors.inspectionWork.nodeWidthOutOfRange'`。

2. 版面預設寬度
   - 指令：`pnpm --filter uavshield-frontend exec vitest run src/pages/inspectionCanvasLayout.test.ts`
   - 結果：`2 failed | 38 passed (40)`
   - 失敗輸出：
     - `操作、結果與共用步驟節點未設定寬度時預設 350`：`AssertionError: expected 200 to be 350`
     - `判定節點和其他節點一樣可調寬，未設定時預設 350`：`AssertionError: expected 260 to be 350`

3. 判定節點拖曳與保存
   - 指令：`pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkNodeWidth.test.tsx`
   - 結果：`4 failed | 4 passed (8)`
   - 失敗輸出摘要：
     - `操作、結果、共用步驟與判定節點都提供右下角拖曳點`：`Unable to find an element by: [data-testid="resize-decision-1"]`
     - 預設寬度測試：共用步驟與判定節點都是 200/260，不是 350。
     - 判定節點保存與上下限測試：找不到 `resize-live-decision-1` / `resize-end-decision-1`。

4. 瀏覽器流程
   - 指令：`$env:PLAYWRIGHT_PORT="8139"; pnpm --filter uavshield-frontend exec playwright test e2e/formal-inspection-tracer.spec.ts -g "判定節點也可調寬並保留"`
   - 結果：`1 failed`
   - 失敗輸出：
     - `Locator: locator('.react-flow__node:has(.inspection-canvas-node--decision)').locator('.inspection-canvas-node__resizer')`
     - `Expected: 1`, `Received: 0`, timeout 5000ms。

## Result

2026-12-03 完成票 01。

### 變更

- `frontend/src/pages/inspectionCanvasLayout.ts`：操作、結果、共用步驟與判定節點的預設寬度都改為 350px；`nodeWidth` 與 `nodeSize` 對判定節點改為使用儲存寬度並套用 200–480 的 clamp，不再固定 260px。自動排列與情境框仍沿用既有實測尺寸來源。
- `frontend/src/pages/InspectionWorkCanvas.tsx`：`DecisionData` 接上既有的寬度拖曳資料，判定節點右下角顯示與其他節點相同的 `NodeResizeControl`，放開後走同一條 `onResizeNode` 儲存與復原路徑。
- `backend/src/uavshield/inspection_work/service.py`、`models.py`：移除判定節點不可帶寬度的規則；所有節點種類的寬度都只檢查 200–480，超出範圍仍回 `errors.inspectionWork.nodeWidthOutOfRange`。沒有 `width` 的舊資料照常載入。
- `frontend/src/i18n/zh-TW.ts`：移除已不再使用的 `nodeWidthNotAllowed` 文案。
- 測試更新：
  - `backend/tests/test_inspection_work_canvas.py`：判定節點寬度保存、超出範圍拒絕、舊專案沒有 width 仍可載入。
  - `frontend/src/pages/inspectionCanvasLayout.test.ts`：四種節點預設 350 與判定節點寬度 clamp。
  - `frontend/src/pages/ProjectInspectionWorkNodeWidth.test.tsx`：判定節點拖曳點、即時寬度、保存、上下限。
  - `frontend/e2e/formal-inspection-tracer.spec.ts`：操作與判定節點都可拖曳；判定節點調整後重新載入保留。上下限流程改為先縮窄再拉寬，避免預設 350 加上第一次拖曳已到 480 造成後續 no-op。

### 驗證

- 後端：`uv run --project backend pytest backend/tests/test_inspection_work_canvas.py -q` → `28 passed`
- Vitest（逐檔）：
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/inspectionCanvasLayout.test.ts` → `40 passed`
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkNodeWidth.test.tsx` → `8 passed`
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/inspectionCanvasAutoLayout.test.ts` → `9 passed`
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → `52 passed`
- 型別：`npx tsc --noEmit`（`frontend/`）→ 通過，無輸出
- 建置：`pnpm build` → 成功
- Lint／格式：`pnpm lint` → 全部通過
- API 型別：`pnpm api:types:check` → 無差異
- 瀏覽器：`$env:PLAYWRIGHT_PORT="8139"; pnpm --filter uavshield-frontend exec playwright test e2e/formal-inspection-tracer.spec.ts -g "判定節點也可調寬並保留"` → `1 passed`

### 已知限制

- 依指示沒有一次跑完整個前端 Vitest 套件，只逐檔執行受影響的測試。
- Playwright 只跑本票受影響的單一測試，沒有重跑整個 `formal-inspection-tracer.spec.ts`。
- 圖組顯示、控制列與圖說位置未修改，留給票 02。

## Exclusions

- 不改圖組的顯示、控制列或圖說位置（票 02）。
- 不改節點高度行為。
- 不改判定節點的問題、選項或流程語意。

## Comments

2026-12-03：依 `figure-group-display` spec 建立。使用者確認判定節點也要可調寬、預設 350。

2026-12-03：合併並驗證通過（單元測試、tsc、build、lint、E2E 13 passed），標為 resolved。
