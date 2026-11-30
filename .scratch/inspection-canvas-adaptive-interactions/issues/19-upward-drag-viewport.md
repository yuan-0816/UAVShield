# 19: 往左上拖曳不得改變畫布視角

**What to build:** 節點往情境框上緣拖曳、造成整欄情境框往上位移時，只能重排內容，不得改變目前 viewport transform；拖曳接近畫布邊緣也不得觸發自動平移或重新置中。

**Blocked by:** None

**Status:** resolved

- [x] 重現並量測：節點往上拖到情境框上緣之外時，記錄拖曳前後的 viewport transform。
- [x] 修正後 `x`、`y`、`zoom` 在整個拖曳與放開過程保持不變。
- [x] 拖曳接近畫布上緣或左緣時不觸發 React Flow 自動平移。
- [x] 整欄情境框往上位移與外層節點置中仍正常運作。
- [x] 往左拖曳撞到共用步驟後節點停在內距的行為不變。
- [x] 正式瀏覽器流程以實際指標事件斷言 transform 不變、內容有重排，並先看到紅燈。
- [x] 若原因是既有 `autoPanOnNodeDrag` 或自訂平移路徑，記錄實際根因與修正。

## Diagnosis

量測方式：Playwright 以實際指標事件拖曳第一個情境的節點，於拖曳前、拖曳中每 25px
及放開後讀取 `.react-flow__viewport` 的 computed matrix（`x`、`y`、`zoom`），並以
`document.elementFromPoint` 確認近邊緣拖曳的起點落在畫布空白。

1. 節點本身往上拖曳的路徑已經不會平移視角：`autoPanOnNodeDrag={false}` 從票 08
   就在 `InspectionWorkCanvas` 上，React Flow 的 `XYDrag.autoPan()` 會直接返回。
   實測拖曳 300px 直到游標抵達畫布最上緣，`x`、`y`、`zoom` 全部保持
   `{ x: 84, y: 198.077, zoom: 0.684039 }`，只有情境欄與外層節點重排。
2. 真正會改變 viewport 的是 React Flow 的框選自動平移：v12.12.1 的
   `autoPanOnSelection` 預設為 `true`，`ReactFlow` 沒有覆寫它。情境框本體
   `pointer-events: none`、共用步驟與鎖定作業的節點也不可拖曳，因此從這些表面
   開始拖曳會被 React Flow 當成畫布框選；游標一靠近畫布邊緣，`Pane.autoPan()`
   就以 requestAnimationFrame 持續呼叫 `panBy`。
3. 實測框選從情境框空白拖到畫布上緣，viewport 在 800ms 內由
   `{ x: 84, y: 204.399, zoom: 0.662461 }` 變成 `{ x: 84, y: 919.243, zoom: 0.662461 }`。
   這就是使用者看到「往上拖曳後視角被平移」的來源：拖曳若落在不可拖曳表面或
   框面空白，React Flow 會改走框選路徑，而框選仍保留自動平移。

修正方向：保留 `autoPanOnNodeDrag={false}`，同時設定
`autoPanOnSelection={false}`，讓所有由畫布開始的拖曳在靠近任何邊緣時都不再
自動平移。框選、Ctrl 平移、左側欄距夾住與情境欄往上成長的行為不變。

### 紅燈紀錄

修改前先加入斷言（元件層與正式瀏覽器流程），皆為預期失敗：

- 元件層 `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`：
  `AssertionError: expected undefined to be false`，位置在
  `expect(capturedFlow.current?.autoPanOnSelection).toBe(false)`。
- 瀏覽器流程
  `npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "自適應畫布互動"`
  （為避開其他工作樹佔用的 8123 埠，使用本票暫存設定 `--config=playwright.ticket19.config.ts`，
  埠 8131）：
  `expect(edgeDuring).toEqual(viewportBefore)` 失敗，
  `- "y": 204.399` / `+ "y": 919.243`。

## Exclusions

- 不改變票 08 的往左／往上欄位成長規則。
- 不改動 Ctrl 平移。
- 不改動縮放或「顯示全部」命令。

## Result

已完成，狀態維持 `claimed`，未標記 `resolved`。

### 修正

`InspectionWorkCanvas` 的 `<ReactFlow>` 在既有 `autoPanOnNodeDrag={false}` 旁新增
`autoPanOnSelection={false}`。這關閉 React Flow 唯一殘留的自動平移路徑；節點拖曳
本身早就不會平移，但落在情境框空白、共用步驟或鎖定作業等不可拖曳表面的拖曳會被
當成框選，靠近邊緣時仍會自動平移。框選、Ctrl 平移、左側欄距夾住、情境欄往上／
往左成長與外層節點置中都沒有改動。

### 回歸覆蓋

- 元件層 `ProjectInspectionWorkCanvasToolbar.test.tsx` 的「固定單一互動」測試新增
  `autoPanOnNodeDrag` 與 `autoPanOnSelection` 皆為 `false` 的斷言。
- 正式瀏覽器流程 `formal-inspection-tracer.spec.ts` 的「自適應畫布互動」測試：
  - 往上拖曳 120px 時在指標放開前後各讀一次 viewport，斷言 `x`、`y`、`zoom` 與
    拖曳前完全相同，同時情境框與下方情境確實往上重排。
  - 從畫布空白（`elementFromPoint` 確認為 `.react-flow__pane`）拖出框選並把指標
    移到畫布最上緣停留 800ms，斷言 viewport 仍完全不變；放開後再斷言一次。

### 驗證結果（逐檔執行）

- `npx vitest run src/pages/inspectionCanvasLayout.test.ts`
  → 1 passed，33 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`
  → 1 passed，14 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx`
  → 1 passed，47 tests passed。
- `npx tsc --noEmit`（frontend）
  → 無輸出，通過。
- `pnpm build`（repo 根目錄）
  → 成功，`dist/assets/index-CQt4VgY9.js` 3,320.14 kB；僅有既有的 chunk 大小警告。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts`
  （因其他工作樹同時佔用 8123 埠，改用本票暫存的 `playwright.ticket19.config.ts`，
  埠 8131 與獨立資料目錄；等同同一份正式瀏覽器流程）
  → 6 passed（1.2m）。

### 合併後驗證

分支已合併 `inspection-canvas-adaptive-interactions`（合併進來的最新提交為票 17
`0071d4a feat: batch delete selected canvas nodes and connections`），無衝突。

- `npx tsc --noEmit` → 通過。
- `pnpm build` → 成功。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts`（同上的 8131 暫存設定）
  → 6 passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 48 passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`
  → 13 passed、1 failed。失敗的是票 17 合併帶來的既有測試
  「Ctrl+A 選取全部、Esc 清除，Delete 只刪除單一選取項目」，它在
  `0071d4a`（未含本票提交）上同樣失敗：該測試仍斷言多選 Delete 不會批次刪除，
  與票 17 已實作的批次刪除契約衝突，屬票 17 的測試債，不由本票修改。

### 限制

- 8123 埠在本機被其他工作樹的 E2E 伺服器佔用，最終瀏覽器驗證以 8131 的暫存設定
  執行；暫存設定與診斷用 spec 未納入提交。
- 依賴 React Flow 12.12.1 的 `autoPanOnSelection` prop 名稱；升級 React Flow 時
  需重新確認此 prop 仍存在。
- 合併後的整合分支仍有一個票 17 的過時元件測試失敗（見上），需由票 17 更新該
  測試的批次刪除預期。

## Comments

2026-11-30：由使用者回報往上拖曳撞到情境框後視角被平移建立；往左的整欄位移屬票 08 既有行為，不在本票改動。
