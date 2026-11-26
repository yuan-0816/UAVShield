# 10: 中性節點外框與動作列拖曳間隙

**What to build:** 讓藍色外框只代表選取，節點靜止時維持中性外框，有效路徑改用內縮藍條辨識；並讓操作、結果、判斷與共用步驟節點的動作列空白內距可以開始拖曳節點，只有實際互動控制本身排除拖曳。

**Blocked by:** None

**Status:** resolved

- [x] 靜止節點外框維持中性 `#d0d7de`；有效路徑不再把 `border-color` 改成藍色。
- [x] 有效路徑改用節點左緣 `box-shadow: inset 3px 0 var(--inspection-path-active)`，不讀成第二層外框。
- [x] 選取環仍使用既有 3px 深藍外框、白色分離環與柔和藍色光暈，數值不變。
- [x] 已選取的有效路徑同時顯示藍色選取環與左緣內縮藍條。
- [x] 錯誤（紅色虛線）、待選（灰色虛線）、未啟用（降低透明度）與有效路徑仍可同時辨識，且不被選取樣式覆蓋。
- [x] 操作、結果、判斷與共用步驟節點的動作列容器不再帶 `nodrag`。
- [x] 動作列中的每個按鈕與下拉觸發按鈕本身帶 `nodrag`，包含新增、插入、刪除節點、新增選項與刪除選項。
- [x] 文字輸入、圖片／圖組、判斷選項列與連線端點仍排除節點拖曳。
- [x] 從按鈕右側或按鈕之間的空白間隙拖曳可移動節點，位置在放開後寫入自動儲存。
- [x] 從同一動作列點擊按鈕仍執行原本操作，不會變成拖曳。
- [x] 樣式、元件與正式瀏覽器流程皆先看到紅燈，再完成綠燈驗證。

## Exclusions

- 不放寬文字輸入、圖片／圖組、判斷選項列、連線端點或情境框標題列的既有互動邊界。
- 不改變專案共用步驟不可拖動的限制，也不改變情境框只能從標題列握把拖曳排序的行為。
- 不調整選取環的顏色、線寬、分離環、光暈或陰影數值。
- 不修改節點拖曳的儲存階段規則、Ctrl 平移行為、後端 API 或專案檔案格式。

## Red-first evidence

指令一：`cd frontend; npx vitest run src/styles.test.ts`

```text
FAIL src/styles.test.ts > 檢測作業畫布樣式 > 自訂節點被選取時以藍框與陰影回饋，且不覆蓋既有狀態語意（US76、票 04、票 10）
AssertionError: expected '.react-flow__node.inspection-path--active .inspection-canvas-node' to contain 'box-shadow: inset 3px 0 var(--inspection-path-active)'
Expected: "box-shadow: inset 3px 0 var(--inspection-path-active)"
Received: ".react-flow__node.inspection-path--active .inspection-canvas-node { border-color: var(--inspection-path-active); box-shadow: 0 0 0 1px var(--inspection-path-active); "

Tests  1 failed | 14 passed (15)
```

原因：有效路徑仍把外框改成藍色並加上外圈藍色陰影，靜止節點看起來已像選取。

指令二：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "票 10"`

```text
FAIL src/pages/ProjectInspectionWorkCanvas.test.tsx > 檢測作業畫布動作列拖曳間隙（票 10）> 操作與結果節點只在按鈕本身排除拖曳，動作列空白可拖動節點
AssertionError: expected "inspection-canvas-node__actions nodrag" not to contain "nodrag"
Expected: "inspection-canvas-node__actions"
Received: "inspection-canvas-node__actions nodrag"

FAIL ... > 判斷節點只在按鈕本身排除拖曳，選項列與問題輸入仍保留操作
AssertionError: expected "inspection-canvas-node__actions nodrag" not to contain "nodrag"

FAIL ... > 共用步驟的動作列也不整列排除拖曳，按鈕仍保留自己的操作
AssertionError: expected "inspection-canvas-node__actions nodrag" not to contain "nodrag"

Tests  3 failed | 30 skipped (33)
```

原因：四個節點的動作列容器都帶 `nodrag`，整列連同按鈕旁與按鈕之間的空白都無法開始拖曳。

指令三：`cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "動作列間隙"`

```text
Error: expect(received).toBeGreaterThan(expected)
Expected: > 60
Received:   0
  at e2e/formal-inspection-tracer.spec.ts:1285:30
```

測試先以 `document.elementFromPoint` 確認起點不在按鈕上、仍在動作列內，再水平拖曳 120px；修正前節點位移為 0，且沒有任何位置儲存請求。

補充驗證：以 Chromium 載入 `src/styles.css` 讀取實際 computed style，修正前錯誤節點為 `border-color: rgb(169, 184, 193)`（後段同權重的中性外框覆蓋紅色），錯誤情境框甚至被重設為實線。因此本票把節點錯誤規則改為雙類別提高權重，讓紅色虛線實際生效；情境框錯誤樣式不在本票範圍，未一併調整。

## Result

- `frontend/src/styles.css`：`.react-flow__node.inspection-path--active .inspection-canvas-node` 改為 `box-shadow: inset 3px 0 var(--inspection-path-active)`，移除藍色 `border-color` 與外圈藍色陰影；已選取的有效路徑在選取環陰影前加上同一條內縮藍條。選取環、待選與未啟用規則維持原值。後段 Prototype 中性外框改為與基礎規則一致的 `#d0d7de`；錯誤節點改用 `.inspection-canvas-node.inspection-canvas-node--error` 提高權重，避免紅色虛線被同權重規則覆蓋。
- `frontend/src/pages/InspectionWorkCanvas.tsx`：操作、結果、判斷與共用步驟節點的 `.inspection-canvas-node__actions` 移除 `nodrag`；新增、刪除、插入欄位、新增選項與刪除選項等按鈕各自加上 `nodrag`。文字輸入、圖組、判斷選項列、連線端點、共用步驟根節點與新增共用步驟入口維持原有排除。
- `frontend/src/styles.test.ts`：改寫選取樣式合約，斷言中性外框、內縮藍條、選取環數值不變、已選取有效路徑同時具備兩者，以及錯誤、待選、未啟用仍各自宣告。
- `frontend/src/pages/ProjectInspectionWorkCanvas.test.tsx`：新增三個元件測試，逐一檢查操作／結果、判斷與共用步驟節點只由按鈕本身排除拖曳；並改寫既有「節點一般表面可直接拖曳」測試中原本要求動作列帶 `nodrag` 的斷言。
- `frontend/e2e/formal-inspection-tracer.spec.ts`：新增正式瀏覽器流程，從動作列按鈕右側空白開始拖曳，以 `elementFromPoint` 證明起點不在按鈕上，斷言節點位移與自動儲存位置，再點擊同一列的＋確認選單仍可開啟。

驗證（皆實際執行）：

- `npx vitest run src/styles.test.ts` → 1 file，15 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 1 file，33 tests passed。
- `npx tsc --noEmit` → 無錯誤。
- `pnpm build` → 通過（僅既有 chunk 大小警告）。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts` → 4 tests passed。

## Comments

2026-11-26：claimed；同日完成並轉為 resolved。票 04 與票 06 中「動作列整列排除拖曳」與「有效路徑藍框」的舊描述由本票補強，內容仍成立。
