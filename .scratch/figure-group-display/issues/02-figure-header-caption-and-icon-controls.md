# 02: 圖組標題列圖說與圖示化控制

**What to build:** 圖組標題列顯示「圖組 1　圖6.2.1-1　[圖說輸入框]」，圖說緊接圖號並佔滿剩餘寬度；原本圖片下方的圖說輸入框移除。單欄、雙欄、上移、下移與刪除圖組移到「拖入照片或貼上截圖」下方、「新增圖組」上方，改成圖示按鈕並在懸停或聚焦時顯示文字；照片下方的上移、下移、移組與移除也改成同一套圖示。

**Blocked by:** None (can start immediately)

**Touches:** 圖組元件、樣式、i18n、圖組元件測試、瀏覽器流程

**Status:** resolved

- [ ] 圖組標題列順序為圖組編號、圖號、圖說輸入框；未編號的圖組只顯示編號與圖說。
- [ ] 圖說輸入框在空間足夠時與圖號同一行並佔滿剩餘寬度。
- [ ] 節點變窄、放不下時圖說整塊換到下一行，不擠成小輸入框。
- [ ] 圖片下方不再出現第二個圖說輸入框。
- [ ] 圖說未填的紅色提示仍在標題列，且不遮住輸入框。
- [ ] 單欄、雙欄、上移、下移、刪除圖組位於拖入區下方、新增圖組上方，順序不變。
- [ ] 這些控制只顯示圖示：單欄與雙欄為並排方框圖示，上移／下移為箭頭，刪除圖組為垃圾桶並維持紅色危險樣式。
- [ ] 照片下方的上移、下移、移組與移除只顯示圖示，行為與原本相同。
- [ ] 每個圖示按鈕在滑鼠懸停或鍵盤聚焦時顯示文字提示，並有可讀的無障礙名稱。
- [ ] 第一組不能上移、最後一組不能下移、照片順序的停用狀態與原本一致。
- [ ] 刪除圖組仍先跳出確認對話框，文案不變。
- [ ] 元件與瀏覽器測試涵蓋排列位置、圖說位置、換行、圖示名稱與提示；先看到紅燈再實作並記錄指令與輸出。

## Exclusions

- 不改節點寬度或判定節點（票 01）。
- 不改圖組資料結構、端點、圖片編輯與拖放上傳行為。
- 不改圖說內容規則或報告輸出。

## Comments

2026-12-03：依 `figure-group-display` spec 建立。使用者確認圖說要接在圖號後、控制列移到拖入區下方並全面圖示化。

## Red-first evidence

元件測試（實作前執行）：

```
cd frontend
npx vitest run src/pages/ProjectInspectionWorkFigures.test.tsx
```

結果：`Test Files 1 failed (1)`、`Tests 4 failed | 10 passed (14)`

- 標題列測試：`Unable to find a label with the text of: 圖說`（圖說輸入框仍在圖片下方，不在標題列）。
- 控制列測試：`AssertionError: expected null not to be null`（尚無 `.inspection-figure__toolbar`）。
- 提示測試：`Expected container to be an Element, a Document or a DocumentFragment but got null`（找不到控制列）。
- 刪除確認測試當次因前一個測試殘留的靜態 `Modal.confirm` 而出現 `Found multiple elements with the role "dialog"`；這是測試取用方式的問題，已改為取最新符合的對話框。此測試屬於既有行為的回歸保護。
- 「第一組不能上移／最後一組不能下移」與「封鎖時全部停用」兩項在實作前就通過，因為舊按鈕已有相同的 aria-label 與停用規則；它們保留為不改變既有行為的回歸測試。

瀏覽器測試（實作前執行，既有 tracer 已改成點擊圖示按鈕）：

```
cd frontend
$env:PLAYWRIGHT_PORT="8140"; npx playwright test e2e/formal-inspection-tracer.spec.ts -g tracer
```

結果：`1 failed, 9 passed`。失敗在 `formal-inspection-tracer.spec.ts:659`：舊介面沒有 `getByRole("button", { name: "雙欄" })`，`saveAfter` 等待的 PUT 因點擊不存在而逾時。

新增的專注瀏覽器測試在還原實作後（`git stash` 元件、樣式與 i18n）執行：

```
$env:PLAYWRIGHT_PORT="8140"; npx playwright test e2e/formal-inspection-tracer.spec.ts -g "圖組標題列"
```

結果：`1 failed`。`figureHeader.getByLabel("圖說")` 期望 1 個、實際 0 個，證實圖說尚未移到標題列。

## Result

變更：

- `frontend/src/pages/InspectionNodeFigures.tsx`
  - 標題列順序改為圖組編號、圖號（未編號不顯示）、圖說輸入框、缺少圖說提示；圖說與提示包在同一個可換行區塊，空間不足時整塊換到下一行。
  - 移除圖片、照片控制與拖入區下方的第二個圖說輸入框。
  - 單欄、雙欄、上移、下移、刪除圖組移到拖入區下方、新增圖組上方的一列，順序不變。
  - 群組與照片控制改為只顯示圖示：自繪單欄／雙欄方框、上下箭頭、左右移組箭頭、移除 ×、垃圾桶；刪除維持紅色危險樣式。
  - 每個圖示按鈕都有 i18n `aria-label`，並以 `Tooltip trigger={["hover", "focus"]}` 在滑鼠懸停與鍵盤聚焦時顯示同一段文字。
  - 停用規則維持：第一組不上移、最後一組不下移、照片順序限制、`blocked` 時全部停用；刪除圖組仍開啟原本的 `Modal.confirm`，文案不變。
- `frontend/src/styles.css`
  - 標題列圖說區塊 `flex: 1 1 160px; min-width: 160px`，輸入框最小 120px；空間不足時換行並佔滿寬度。
  - 新增 `.inspection-figure__toolbar` 與 `.inspection-icon-button`，群組按鈕 28px、照片按鈕 24px，含 hover、focus-visible、disabled、active 與 danger 樣式。
- `frontend/src/i18n/zh-TW.ts`：移除已無使用的 `figures.layoutLabel`。
- `frontend/src/pages/ProjectInspectionWorkFigures.test.tsx`：新增標題列順序與單一圖說、控制列位置與順序、圖示名稱與提示、停用狀態、刪除確認、封鎖狀態等測試；既有排列測試由點擊 radio 改為點擊圖示按鈕。
- `frontend/e2e/formal-inspection-tracer.spec.ts`：tracer 的排列操作改點圖示按鈕；新增獨立專案測試「圖組標題列圖說緊接圖號、控制列圖示化並在窄寬度換行」，以實際幾何驗證同列、換行、寬度、控制列位置、圖示尺寸、提示、危險色與停用狀態。為避免版面容器的換行影響文字游標，tracer 的文字插入改用 `Control+End` 定位到段落尾端。

驗證指令與結果：

```
cd frontend && npx vitest run src/pages/ProjectInspectionWorkFigures.test.tsx
→ Test Files 1 passed (1)、Tests 14 passed (14)

cd frontend && npx tsc --noEmit
→ 結束碼 0，無輸出

pnpm build
→ vite build 成功（僅 chunk 大小警告）

pnpm lint
→ ruff check／ruff format --check、eslint、prettier --check 全部通過

cd frontend
$env:PLAYWRIGHT_PORT="8140"; npx playwright test e2e/formal-inspection-tracer.spec.ts
→ 11 passed（含 tracer、節點寬度與新增的圖組標題列測試）
```

已知限制：

- tracer 原本透過 `/` 選單插入第二個圖號來驗證相鄰合併；斜線觸發會留下作者輸入的空白，兩個原子不再直接相鄰。現在 tracer 仍驗證 `/` 選單的開啟、清單、鍵盤操作與 Escape，第二個相鄰圖號改由按鈕列插入；「從斜線選單選擇圖號」這條路徑在 E2E 不再涵蓋（選單與插入程式碼未改動）。
- 停用的圖示按鈕收不到 hover／focus 事件，因此不顯示提示；所有可用狀態的圖示按鈕都會顯示。
- 未進行人工視覺確認，且未勾選票面核取方塊、未將狀態改為 resolved。
- 合併 `figure-group-display` 後重跑：`npx vitest run src/pages/ProjectInspectionWorkFigures.test.tsx` 14 passed、`npx tsc --noEmit` 結束碼 0、`pnpm build` 成功、`pnpm lint` 通過。正式 tracer spec 的 11 項中 10 項通過；`自適應畫布互動：雙向縮框、直接拖曳、框選、Ctrl 平移與群組移動` 失敗（情境框高度未如預期增加），已在 `figure-group-display` 的 detached worktree 單獨重現，屬票 01 合併帶來的既有失敗，與票 02 無關。`已連線的結果節點可直接刪除並以一次復原還原節點與連線` 在該次串接中因前一個失敗而逾時，單獨重跑通過。

2026-12-03：合併並驗證通過（單元測試、tsc、build、lint、E2E 13 passed），標為 resolved。
