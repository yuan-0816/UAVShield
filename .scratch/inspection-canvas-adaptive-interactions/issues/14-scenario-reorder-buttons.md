# 14: 情境排序改用緊湊上下圖示按鈕

**What to build:** 移除情境框標題列的拖曳握把，改用標題列右側一組緊湊的上移／下移圖示按鈕調整情境順序。第一個情境的上移與最後一個情境的下移停用；按鈕使用單色向量圖示、i18n 無障礙名稱，滑鼠懸浮與鍵盤聚焦都顯示名稱。

**Blocked by:** None

**Status:** resolved

- [x] 情境框不再顯示拖曳握把，也不再提供拖曳排序的游標或拖曳區域。
- [x] 標題列提供上下移圖示按鈕，點擊後情境順序改變並維持自動版面。
- [x] 按鈕維持緊湊點擊區，不顯著增加標題列高度或占用過大寬度。
- [x] 第一個情境的上移按鈕停用、最後一個情境的下移按鈕停用。
- [x] 每次排序只送出一次保存，並可用一次復原／重做還原。
- [x] 按鈕具 i18n 無障礙名稱，滑鼠懸浮與鍵盤聚焦都顯示提示。
- [x] 情境框內空白仍可框選，框內 Ctrl 平移、名稱編輯、更多選單與新增第一個步驟不受影響。
- [x] 元件與正式瀏覽器測試涵蓋按鈕順序變更、首尾停用、保存與復原，並先看到紅燈。

## Exclusions

- 不允許自由拖動情境框位置。
- 不改動情境順序的資料格式或後端 API。
- 不改動情境框尺寸、左／上成長或外層節點置中規則。

## Comments

2026-11-27：由使用者回報「握把拖動後放開會回原位」建立。現行握把只做排序，未跨過其他情境時會回到原位；改以按鈕提供明確、可預期的排序操作。

## Red-first evidence

指令：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx src/styles.test.ts`

修正前（實作尚未加入，測試先更新）：

```
Test Files  2 failed (2)
      Tests  3 failed | 20 passed (23)

FAIL src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx
  > 情境上下移按鈕調整順序、首尾停用且只送出一次排序命令
Unable to find an accessible element with the role "button" and name "上移情境"
（DOM 仍為 .inspection-canvas-scenario__grip.inspection-canvas-scenario__drag）

FAIL src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx
  > 情境排序可用一次復原還原並可重做
Unable to find an accessible element with the role "button" and name "上移情境"

FAIL src/styles.test.ts
  > 情境框空白表面讓指標事件穿透，只有互動區重新接住事件（票 09、票 14）
Error: styles.css 找不到選擇器 .inspection-canvas-scenario__order-button
```

指令：`cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts -g "自適應畫布互動" --config playwright.ticket14.config.ts`

（本機 8123 已被其他 worktree 的正式伺服器佔用，因此以同內容的暫存設定改用 8124；執行後已刪除暫存設定。）

```
1) [chromium] e2e/formal-inspection-tracer.spec.ts:913
   Error: expect(locator).toBeDisabled() failed
   Locator: locator('.react-flow__node:has(.inspection-canvas-scenario)').first()
     .getByRole('button', { name: '上移情境' })
   Expected: disabled
   Error: element(s) not found
```

原因：情境框仍以標題列握把排序，尚未渲染上下移圖示按鈕。

## Result

- 移除情境框標題列握把、`.inspection-canvas-scenario__drag`、`SCENARIO_DRAG_SELECTOR`、`dragHandle` 與 `scenarioOrderAfterDrag`；情境框改為 `draggable: false`，不再有拖曳排序路徑，框內節點跟隨框位移的舊邏輯一併移除。
- 標題列右側新增 32×32 單色向量圖示按鈕（`ArrowUpOutlined`／`ArrowDownOutlined`），以 `role="group"` 組成一組；第一個情境停用上移、最後一個停用下移。按鈕透過既有 `onReorderScenarios` 送出單一命令，維持一次保存與一次復原／重做。停用條件沿用 `commandsBlocked`。
- 按鈕具 i18n 無障礙名稱（`inspectionWork.canvas.scenarioMoveUp`／`scenarioMoveDown`／`scenarioOrderGroup`），並以 hover／focus Tooltip 顯示名稱；移除不再使用的 `scenarioDragHandle`。
- 情境框面仍 `pointer-events: none`，只有標題輸入、順序按鈕、更多選單、錯誤文字與新增第一個步驟重新接住事件；框內空白框選與 Ctrl 平移不受影響。
- 元件測試改以角色與可翻譯名稱操作按鈕，涵蓋首尾停用、單次排序命令、無額外自動儲存、復原與重做；樣式測試改斷言 32×32 點擊區與握把選擇器不存在；正式流程測試改以按鈕排序並驗證 Tooltip、儲存結果、復原與重做。

驗證（逐檔執行）：

- `npx vitest run src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx` → 8 tests passed。
- `npx vitest run src/styles.test.ts` → 15 tests passed。
- `npx vitest run src/pages/inspectionCanvasLayout.test.ts` → 35 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 首次 33 個測試中 1 個無關的文字編輯測試於 15 秒逾時（機器負載）；以 `--testTimeout 45000` 重跑同檔 → 33 tests passed。
- `npx tsc --noEmit` → 無錯誤。
- `pnpm build` → 通過。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts --config playwright.ticket14.config.ts` → 4 tests passed。

限制：正式 Playwright 設定固定使用 8123；驗證期間該埠由其他 worktree 的伺服器占用，因此以暫存設定改用 8124，未變更專案設定。

合併後驗證（`inspection-canvas-adaptive-interactions` 已含票 11，無衝突）：`npx tsc --noEmit`、`npx vitest run src/styles.test.ts`（15 passed）、`npx vitest run src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx`（8 passed）、`pnpm build`、`npx playwright test e2e/formal-inspection-tracer.spec.ts --config playwright.ticket14.config.ts`（4 passed）全數通過。

## Review fixes (2026-11-27)

### A. 移除 scenario frame drag 死路徑

- `frontend/src/pages/inspectionCanvasLayout.ts`：移除 `draggedFrame`、`reference` 與 `drag[scenario.scenario_id]` 分支及過時註解；節點拖曳仍以 frame origin 換算相對位置。
- `frontend/src/pages/InspectionWorkCanvas.tsx`：`handleNodesChange` 不再把 scenario id 當成可拖曳，也不再保留標題列拖曳跟隨分支。
- `frontend/src/pages/inspectionCanvasLayout.test.ts`：移除兩個已不存在的「拖曳整個情境框」測試；節點拖曳與左／上成長測試保留。
- `cd frontend; npx vitest run src/pages/inspectionCanvasLayout.test.ts` → 33 passed。

### F. 停用排序按鈕提示

- 上下移按鈕保留原生 `title` 作為停用狀態（無法 focus）的提示備援；不新增 tabindex，也不把停用按鈕變成可聚焦控制。
- `ProjectInspectionWorkScenarioLifecycle.test.tsx` 斷言四個按鈕的 title、停用狀態與沒有額外 tabindex。
- Playwright 流程分別驗證兩個啟用按鈕的 hover／focus tooltip。

### G. 移除多餘 inline pointerEvents

- 移除情境名稱輸入、順序按鈕、更多選單、錯誤文字與新增第一個步驟上多餘的 inline `pointerEvents: "auto"`；保留情境框 React Flow 節點外層的 `pointerEvents: "none"` 覆寫。
- 樣式仍是唯一互動來源：Vitest 設定 `test.css: true` 並在 `src/test/setup.ts` 載入 `styles.css`，讓元件測試依實際 CSS 判斷互動區可點擊。
- 名稱輸入、更多選單、順序按鈕、新增第一個步驟與空白框選仍由元件測試與 Playwright 覆蓋。

### 覆核後驗證

- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx` → 8 passed。
- `cd frontend; npx vitest run src/styles.test.ts` → 16 passed。
- `cd frontend; npx tsc --noEmit` → 無錯誤。
- `pnpm build` → 通過。
- `cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts e2e/project-workspace-layout.spec.ts` → 8 passed。
